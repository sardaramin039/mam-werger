import fs from 'fs';
import path from 'path';
import { initializeApp, getApps, getApp, cert, applicationDefault, App } from 'firebase-admin/app';
import { getAuth, Auth } from 'firebase-admin/auth';
import { getFirestore, Firestore } from 'firebase-admin/firestore';

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

const readFirebaseAppletConfig = (): FirebaseAppletConfig | null => {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        return parsed as FirebaseAppletConfig;
      }
    }
  } catch (err) {
    console.warn('[firebaseAdmin] Unable to read firebase-applet-config.json:', err);
  }
  return null;
};

const resolveProjectId = (): string | undefined => {
  const envId = process.env.FIREBASE_PROJECT_ID?.trim();
  if (envId) return envId;

  const config = readFirebaseAppletConfig();
  if (config && typeof config.projectId === 'string' && config.projectId.trim()) {
    return config.projectId.trim();
  }

  return undefined;
};

const resolveDatabaseId = (): string | undefined => {
  const config = readFirebaseAppletConfig();
  if (config && typeof config.firestoreDatabaseId === 'string' && config.firestoreDatabaseId.trim()) {
    return config.firestoreDatabaseId.trim();
  }

  const envDbId = process.env.FIREBASE_DATABASE_ID?.trim();
  if (envDbId) return envDbId;

  return undefined;
};

const getFirebaseAdminApp = (): App => {
  if (getApps().length > 0) {
    return getApp();
  }

  const projectId = resolveProjectId();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();

  if (clientEmail && privateKey) {
    return initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey,
      }),
      ...(projectId ? { projectId } : {}),
    });
  }

  return initializeApp({
    credential: applicationDefault(),
    ...(projectId ? { projectId } : {}),
  });
};

const adminApp = getFirebaseAdminApp();
const databaseId = resolveDatabaseId();

export const adminAuth: Auth = getAuth(adminApp);
export const adminDb: Firestore =
  databaseId && databaseId !== '(default)'
    ? getFirestore(adminApp, databaseId)
    : getFirestore(adminApp);

export function getFirebaseAdminConfigSummary(): {
  projectIdConfigured: boolean;
  databaseIdConfigured: boolean;
  credentialSource: 'cert' | 'adc';
} {
  const hasCert = Boolean(
    process.env.FIREBASE_CLIENT_EMAIL?.trim() && process.env.FIREBASE_PRIVATE_KEY?.trim()
  );
  return {
    projectIdConfigured: Boolean(resolveProjectId()),
    databaseIdConfigured: Boolean(databaseId && databaseId !== '(default)'),
    credentialSource: hasCert ? 'cert' : 'adc',
  };
}
