import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { HUB_ID, isActiveStaffRole, type StaffSession, type UserProfile } from '../types';
import { cleanStr, todayISO } from './accountingEngine';
import { buildStaffSessionId, inferDeviceLabel } from './staffAuditEngine';

const SESSION_STORAGE_KEY = 'yahya_hub_staff_session_v1';

interface StoredSessionRef {
  sessionId: string;
  uid: string;
  loginDate: string;
}

function readStoredSessionRef(): StoredSessionRef | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSessionRef>;
    if (
      typeof parsed.sessionId === 'string' &&
      parsed.sessionId.length > 0 &&
      typeof parsed.uid === 'string' &&
      typeof parsed.loginDate === 'string'
    ) {
      return {
        sessionId: parsed.sessionId,
        uid: parsed.uid,
        loginDate: parsed.loginDate,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredSessionRef(ref: StoredSessionRef | null): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (!ref) {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(ref));
    }
  } catch {
    // Ignore storage access errors in private browsing modes
  }
}

export function getActiveStoredSessionId(uid?: string): string | null {
  const ref = readStoredSessionRef();
  if (!ref) return null;
  if (uid && ref.uid !== uid) return null;
  return ref.sessionId;
}

export async function startOrResumeStaffSession(profile: UserProfile): Promise<string | null> {
  if (!profile.active || !isActiveStaffRole(profile.role) || profile.role === 'pending') {
    return null;
  }

  const today = todayISO();
  const deviceLabel = inferDeviceLabel(
    typeof navigator !== 'undefined' ? navigator.userAgent : ''
  );
  const safeName = cleanStr(profile.name || profile.email || 'Staff Member', 80) || 'Staff Member';
  const safeEmail = cleanStr(profile.email || 'staff@yahyahub.local', 120) || 'staff@yahyahub.local';

  const stored = readStoredSessionRef();

  try {
    if (stored && stored.uid === profile.uid && stored.loginDate === today) {
      const existingRef = doc(db, 'staff_sessions', stored.sessionId);
      const snap = await getDoc(existingRef);
      if (snap.exists()) {
        const data = snap.data() as StaffSession;
        if (data.status === 'active' && data.uid === profile.uid) {
          await updateDoc(existingRef, {
            lastSeenAt: serverTimestamp(),
            userName: safeName,
            deviceLabel,
          });
          return stored.sessionId;
        }
      }
    }

    const sessionId = buildStaffSessionId(profile.uid);
    const sessionDoc: StaffSession = {
      sessionId,
      hubId: HUB_ID,
      uid: profile.uid,
      userName: safeName,
      userEmail: safeEmail,
      role: profile.role,
      loginDate: today,
      deviceLabel,
      status: 'active',
      loginAt: serverTimestamp(),
      lastSeenAt: serverTimestamp(),
      logoutAt: null,
    };

    await setDoc(doc(db, 'staff_sessions', sessionId), sessionDoc);
    writeStoredSessionRef({ sessionId, uid: profile.uid, loginDate: today });
    return sessionId;
  } catch (err) {
    // Never block staff counter login if session audit write fails offline or due to pending rules
    console.warn('Unable to record staff login session:', err);
    return null;
  }
}

export async function heartbeatStaffSession(
  sessionId: string,
  profile: UserProfile
): Promise<void> {
  if (!sessionId || !profile.active || !isActiveStaffRole(profile.role)) return;
  const deviceLabel = inferDeviceLabel(
    typeof navigator !== 'undefined' ? navigator.userAgent : ''
  );
  const safeName = cleanStr(profile.name || profile.email || 'Staff Member', 80) || 'Staff Member';
  try {
    await updateDoc(doc(db, 'staff_sessions', sessionId), {
      lastSeenAt: serverTimestamp(),
      userName: safeName,
      deviceLabel,
    });
  } catch {
    // Ignore transient heartbeat errors (e.g. offline mode or session already closed)
  }
}

export async function endStaffSession(sessionId?: string | null): Promise<void> {
  const stored = readStoredSessionRef();
  const targetId = sessionId || stored?.sessionId;
  writeStoredSessionRef(null);
  if (!targetId) return;

  try {
    await updateDoc(doc(db, 'staff_sessions', targetId), {
      status: 'ended',
      lastSeenAt: serverTimestamp(),
      logoutAt: serverTimestamp(),
    });
  } catch {
    // Best-effort during sign-out
  }
}

export async function ownerCloseStaleStaffSession(sessionId: string): Promise<void> {
  const path = `staff_sessions/${sessionId}`;
  try {
    await updateDoc(doc(db, 'staff_sessions', sessionId), {
      status: 'ended',
      lastSeenAt: serverTimestamp(),
      logoutAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
