import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { createProjectSourceZip, verifyBootstrappedOwnerIdToken } from './server/sourceZip.ts';
import { BOOTSTRAPPED_OWNER_EMAIL } from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface CatalogParty {
  partyId: string;
  name: string;
  urduName?: string;
  type: string;
}

interface CatalogProduct {
  productId: string;
  sku: string;
  name: string;
  urduAlias?: string;
  unit: string;
  salePrice: number;
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '6mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'yahya-business-hub' });
  });

  app.get('/api/export/source-zip', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization || '';
      const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!idToken) {
        res.status(401).json({ error: 'Missing Authorization Bearer token.' });
        return;
      }

      const firebaseCfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
      const firebaseCfg = JSON.parse(fs.readFileSync(firebaseCfgPath, 'utf8')) as {
        projectId?: string;
      };
      if (!firebaseCfg.projectId) {
        res.status(500).json({ error: 'Firebase projectId missing in configuration.' });
        return;
      }

      await verifyBootstrappedOwnerIdToken({
        idToken,
        projectId: firebaseCfg.projectId,
        ownerEmail: BOOTSTRAPPED_OWNER_EMAIL,
      });

      const { zipBuffer, fileCount } = createProjectSourceZip(__dirname);
      const dateStr = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="yahya-business-hub-source-${dateStr}.zip"`
      );
      res.setHeader('X-Source-File-Count', String(fileCount));
      res.setHeader('Cache-Control', 'no-store');
      res.send(zipBuffer);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to export source archive.';
      const status =
        message.includes('Owner') || message.includes('Email') || message.includes('signature')
          ? 403
          : 401;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/voice/transcribe', async (req: Request, res: Response) => {
    try {
      const { audioBase64, mimeType, language } = req.body as {
        audioBase64?: unknown;
        mimeType?: unknown;
        language?: unknown;
      };

      if (typeof audioBase64 !== 'string' || audioBase64.length === 0 || audioBase64.length > 7_000_000) {
        res.status(400).json({ error: 'Invalid or oversized audio payload.' });
        return;
      }

      const safeMime =
        typeof mimeType === 'string' && /^audio\/[a-zA-Z0-9.+-]+(;.*)?$/.test(mimeType)
          ? mimeType.split(';')[0]
          : 'audio/webm';

      const langHint = language === 'ur-PK'
        ? 'The speaker is speaking Urdu or mixed Urdu/English hardware shop terms (e.g., brass handle, darwaza tala, curtain bracket, piece, dozen, box, cash, udhar).'
        : 'The speaker is speaking English or Pakistani English hardware shop billing terms.';

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: audioBase64,
              },
            },
            {
              text: `Transcribe this hardware shop invoice voice command accurately. ${langHint} Output only the spoken transcript text.`,
            },
          ],
        },
      });

      const transcript = (response.text ?? '').trim();
      res.json({ transcript });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Audio transcription failed.';
      console.error('Voice transcription error:', message);
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/voice/parse-invoice', async (req: Request, res: Response) => {
    try {
      const { transcript, language, invoiceType, parties, products } = req.body as {
        transcript?: unknown;
        language?: unknown;
        invoiceType?: unknown;
        parties?: unknown;
        products?: unknown;
      };

      if (typeof transcript !== 'string' || transcript.trim().length === 0 || transcript.length > 1500) {
        res.status(400).json({ error: 'Please provide a valid spoken transcript.' });
        return;
      }

      const safeParties: CatalogParty[] = Array.isArray(parties)
        ? parties.slice(0, 150).map((p: Record<string, unknown>) => ({
            partyId: String(p.partyId ?? ''),
            name: String(p.name ?? ''),
            urduName: typeof p.urduName === 'string' ? p.urduName : '',
            type: String(p.type ?? 'customer'),
          }))
        : [];

      const safeProducts: CatalogProduct[] = Array.isArray(products)
        ? products.slice(0, 250).map((pr: Record<string, unknown>) => ({
            productId: String(pr.productId ?? ''),
            sku: String(pr.sku ?? ''),
            name: String(pr.name ?? ''),
            urduAlias: typeof pr.urduAlias === 'string' ? pr.urduAlias : '',
            unit: String(pr.unit ?? 'pcs'),
            salePrice: Number(pr.salePrice ?? 0),
          }))
        : [];

      const safeType =
        invoiceType === 'PURCHASE' || invoiceType === 'RETURN' ? invoiceType : 'SALE';

      const ai = getGeminiClient();

      const prompt = [
        `You are a bilingual (Urdu / Roman Urdu / English) POS billing parser for Yahya Hardware & Manufacturing in Pakistan.`,
        `Invoice Type: ${safeType}`,
        `Language Hint: ${typeof language === 'string' ? language : 'ur-PK / en-PK'}`,
        ``,
        `Spoken Command:`,
        `"${transcript.trim()}"`,
        ``,
        `Available Parties (Customers/Vendors):`,
        JSON.stringify(safeParties),
        ``,
        `Available Products Catalog (match English name, SKU, or urduAlias phonetically):`,
        JSON.stringify(safeProducts),
        ``,
        `Instructions:`,
        `1. Fuzzy-match the spoken party name against Available Parties and return matchedPartyId (or empty string if none matches).`,
        `2. Extract every line item mentioned: match productId from Available Products Catalog (or empty string if unmatched), extract numeric qty (default 1 if omitted), and extract unitPrice if spoken (e.g. "850 ke hisab se" -> 850; if not spoken, use the catalog salePrice or 0).`,
        `3. Detect paymentMethod: "Cash" (naqad/cash), "Bank/JazzCash" (jazzcash/easypaisa/bank/online/transfer), or "Credit" (udhar/khata/credit). Default to "Cash" if paid in full or unspecified.`,
        `4. Extract amountPaid (number, or -1 if not explicitly spoken) and discount (number, default 0).`,
        `5. Write a concise 1-sentence interpretationSummary confirming what was extracted.`,
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              matchedPartyId: {
                type: Type.STRING,
                description: 'Matched partyId from Available Parties, or empty string.',
              },
              suggestedPartyName: {
                type: Type.STRING,
                description: 'Spoken party name if no exact party matched.',
              },
              paymentMethod: {
                type: Type.STRING,
                description: 'One of: Cash, Bank/JazzCash, Credit',
              },
              amountPaid: {
                type: Type.NUMBER,
                description: 'Explicitly spoken amount paid, or -1 if not stated.',
              },
              discount: {
                type: Type.NUMBER,
                description: 'Explicitly spoken discount amount, or 0.',
              },
              interpretationSummary: {
                type: Type.STRING,
                description: 'Concise summary of the parsed voice order.',
              },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    productId: {
                      type: Type.STRING,
                      description: 'Matched productId from catalog, or empty string.',
                    },
                    spokenName: {
                      type: Type.STRING,
                      description: 'Item name as understood from speech.',
                    },
                    qty: {
                      type: Type.NUMBER,
                      description: 'Quantity ordered.',
                    },
                    unitPrice: {
                      type: Type.NUMBER,
                      description: 'Spoken unit rate or catalog salePrice.',
                    },
                    confidence: {
                      type: Type.STRING,
                      description: 'high, medium, or low',
                    },
                  },
                },
              },
            },
          },
        },
      });

      const parsedText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(parsedText);
      res.json(parsed);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to parse voice invoice.';
      console.error('Voice parse error:', message);
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/quickbooks/extract-pdf', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization || '';
      const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!idToken) {
        res.status(401).json({ error: 'Missing Authorization Bearer token.' });
        return;
      }

      const firebaseCfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
      const firebaseCfg = JSON.parse(fs.readFileSync(firebaseCfgPath, 'utf8')) as {
        projectId?: string;
      };
      if (!firebaseCfg.projectId) {
        res.status(500).json({ error: 'Firebase projectId missing in configuration.' });
        return;
      }

      await verifyBootstrappedOwnerIdToken({
        idToken,
        projectId: firebaseCfg.projectId,
        ownerEmail: BOOTSTRAPPED_OWNER_EMAIL,
      });

      const { pdfBase64, fileName, reportHint } = req.body as {
        pdfBase64?: unknown;
        fileName?: unknown;
        reportHint?: unknown;
      };

      if (
        typeof pdfBase64 !== 'string' ||
        pdfBase64.trim().length === 0 ||
        pdfBase64.length > 5_500_000
      ) {
        res.status(400).json({ error: 'Invalid or oversized PDF payload (max 4 MB binary).' });
        return;
      }

      const safeFileName = String(fileName ?? 'quickbooks-report.pdf')
        .replace(/[^\w.\- ]/g, '_')
        .slice(0, 80);
      const safeHint = String(reportHint ?? 'auto').slice(0, 40);

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: pdfBase64.trim(),
              },
            },
            {
              text: [
                `Extract tabular QuickBooks Desktop 2011 report rows from "${safeFileName}" (report hint: ${safeHint}).`,
                `Rules:`,
                `1. Extract ONLY Vendor lists, Vendor Balances, Vendor Transactions/AP Ledger, or Inventory Item Valuation rows.`,
                `2. STRICTLY EXCLUDE any Customer names, Customer Invoices, Sales Receipts, or Accounts Receivable (A/R) rows; count any excluded customer rows in excludedCustomerRowsCount.`,
                `3. Preserve exact numbers, dates, voucher references, and negative/parentheses balances verbatim.`,
                `4. Return clean column headers and string[][] row matrix matching headers length.`,
                `5. Add a warning note for any ambiguous, blurry, or subtotal row.`,
              ].join('\n'),
            },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reportTitle: { type: Type.STRING },
              headers: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              rows: {
                type: Type.ARRAY,
                items: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              excludedCustomerRowsCount: { type: Type.INTEGER },
              warnings: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as {
        reportTitle?: string;
        headers?: string[];
        rows?: string[][];
        excludedCustomerRowsCount?: number;
        warnings?: string[];
      };

      res.json({
        requiresManualVerification: true,
        reportTitle: parsed.reportTitle || safeFileName,
        headers: Array.isArray(parsed.headers) ? parsed.headers : [],
        rows: Array.isArray(parsed.rows) ? parsed.rows : [],
        excludedCustomerRowsCount: Number(parsed.excludedCustomerRowsCount || 0),
        warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'PDF extraction failed.';
      const status =
        message.includes('Owner') || message.includes('Email') || message.includes('signature')
          ? 403
          : message.includes('token') || message.includes('Authorization')
            ? 401
            : 500;
      console.error('QuickBooks PDF extraction error:', message);
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Yahya Business Hub server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failure:', err);
  process.exit(1);
});
