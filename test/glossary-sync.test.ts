import { describe, it, expect, beforeEach, vi } from 'vitest';

const mockSetDoc = vi.fn();
const mockUpdateDoc = vi.fn();
const mockGetDocs = vi.fn();
const mockDeleteDoc = vi.fn();
const mockHandleFirestoreError = vi.fn((error: unknown, operationType: string, path: string | null) => {
  throw new Error(
    JSON.stringify({
      error: error instanceof Error ? error.message : String(error),
      operationType,
      path,
    })
  );
});

const DELETE_FIELD_SENTINEL = { __deleteField: true };
const SERVER_TS_SENTINEL = { __serverTimestamp: true };

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: any, name: string) => ({ name })),
  doc: vi.fn((_db: any, col: string, id: string) => ({ path: `${col}/${id}` })),
  getDocs: (...args: any[]) => mockGetDocs(...args),
  setDoc: (...args: any[]) => mockSetDoc(...args),
  updateDoc: (...args: any[]) => mockUpdateDoc(...args),
  deleteDoc: (...args: any[]) => mockDeleteDoc(...args),
  deleteField: () => DELETE_FIELD_SENTINEL,
  query: vi.fn((...args: any[]) => ({ args })),
  where: vi.fn(),
  limit: vi.fn(),
  serverTimestamp: () => SERVER_TS_SENTINEL,
  Timestamp: class FakeTimestamp {
    private ms: number;
    constructor(ms: number) {
      this.ms = ms;
    }
    toMillis() {
      return this.ms;
    }
  },
}));

vi.mock('../lib/firebase', () => ({
  db: {},
  isVerifiedCloudUser: () => 'uid_test_123',
  handleFirestoreError: (err: unknown, op: string, path: string | null) =>
    mockHandleFirestoreError(err, op, path),
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
}));

import {
  upsertCloudGlossaryTerm,
  syncGlossaryWithCloud,
  saveGlossary,
  LockedTerm,
} from '../services/glossaryService';

const makeLocalStorage = () => {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
};

describe('Glossary cloud upsert & sync Firestore rule compatibility', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeLocalStorage());
    mockSetDoc.mockReset();
    mockUpdateDoc.mockReset();
    mockGetDocs.mockReset();
    mockDeleteDoc.mockReset();
    mockHandleFirestoreError.mockClear();
  });

  it('calls updateDoc WITHOUT immutable id/ownerId/createdAt when exists=true', async () => {
    mockUpdateDoc.mockResolvedValueOnce(undefined);

    await upsertCloudGlossaryTerm(
      {
        id: 'term_1797981402218_174f',
        source: 'epistemology',
        target: 'مەعریفەناسی',
        enabled: true,
        createdAt: 1797981402218,
      },
      { exists: true }
    );

    expect(mockSetDoc).not.toHaveBeenCalled();
    expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
    const payload = mockUpdateDoc.mock.calls[0][1];
    expect(payload).not.toHaveProperty('id');
    expect(payload).not.toHaveProperty('ownerId');
    expect(payload).not.toHaveProperty('createdAt');
    expect(payload.context).toEqual(DELETE_FIELD_SENTINEL);
    expect(payload.updatedAt).toEqual(SERVER_TS_SENTINEL);
    expect(payload.status).toBe('LOCKED');
  });

  it('falls back from setDoc to updateDoc on permission-denied when doc already exists', async () => {
    const permErr: any = new Error('Missing or insufficient permissions.');
    permErr.code = 'permission-denied';
    mockSetDoc.mockRejectedValueOnce(permErr);
    mockUpdateDoc.mockResolvedValueOnce(undefined);

    await upsertCloudGlossaryTerm({
      id: 'term_1797981402218_174f',
      source: 'ontology',
      target: 'بوونناسی',
      note: 'Philosophy',
      enabled: false,
      createdAt: 1797981402218,
    });

    expect(mockSetDoc).toHaveBeenCalledTimes(1);
    expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
    expect(mockUpdateDoc.mock.calls[0][1]).not.toHaveProperty('createdAt');
    expect(mockUpdateDoc.mock.calls[0][1].context).toBe('Philosophy');
    expect(mockUpdateDoc.mock.calls[0][1].status).toBe('PROPOSED');
    expect(mockHandleFirestoreError).not.toHaveBeenCalled();
  });

  it('syncGlossaryWithCloud updates modified existing cloud docs via updateDoc and skips project-scoped docs', async () => {
    const localTerms: LockedTerm[] = [
      {
        id: 'term_1797981402218_174f',
        source: 'metaphor',
        target: 'مێتافۆر',
        enabled: true,
        createdAt: 1797981402218,
      },
      {
        id: 'proj_term_1',
        source: 'global_clash',
        target: 'clash',
        enabled: true,
        createdAt: 1797981402219,
      },
    ];
    saveGlossary(localTerms);

    mockGetDocs.mockResolvedValueOnce({
      docs: [
        {
          id: 'term_1797981402218_174f',
          data: () => ({
            id: 'term_1797981402218_174f',
            ownerId: 'uid_test_123',
            sourceTerm: 'metaphor',
            targetTerm: 'خواستن',
            enabled: true,
            status: 'LOCKED',
            createdAt: 1797981402218,
          }),
        },
        {
          id: 'proj_term_1',
          data: () => ({
            id: 'proj_term_1',
            ownerId: 'uid_test_123',
            projectId: 'project_abc',
            sourceTerm: 'global_clash',
            targetTerm: 'project_value',
            enabled: true,
            status: 'LOCKED',
            createdAt: 1797981402219,
          }),
        },
      ],
    });
    mockUpdateDoc.mockResolvedValueOnce(undefined);

    const merged = await syncGlossaryWithCloud();

    expect(mockSetDoc).not.toHaveBeenCalled();
    expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
    expect(mockUpdateDoc.mock.calls[0][0].path).toBe('glossary/term_1797981402218_174f');
    expect(mockUpdateDoc.mock.calls[0][1].targetTerm).toBe('مێتافۆر');
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe('term_1797981402218_174f');
  });

  it('does not re-wrap write errors as OperationType.LIST during syncGlossaryWithCloud', async () => {
    saveGlossary([
      {
        id: 'term_bad_owner',
        source: 'axiom',
        target: 'ئاکسیۆم',
        enabled: true,
        createdAt: 1797981402218,
      },
    ]);

    mockGetDocs.mockResolvedValueOnce({ docs: [] });
    const permErr: any = new Error('Missing or insufficient permissions.');
    permErr.code = 'permission-denied';
    mockSetDoc.mockRejectedValueOnce(permErr);
    mockUpdateDoc.mockRejectedValueOnce(permErr);

    await expect(syncGlossaryWithCloud()).rejects.toThrow();

    expect(mockHandleFirestoreError).toHaveBeenCalledTimes(1);
    expect(mockHandleFirestoreError.mock.calls[0][1]).toBe('update');
    expect(mockHandleFirestoreError.mock.calls[0][2]).toBe('glossary/term_bad_owner');
  });
});
