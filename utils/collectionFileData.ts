// utils/collectionFileData.ts
//
// ==============================================================================
// SETTLEMENT — COLLECTION FILE — TEST DATA (BLR-1051)
// ==============================================================================
//
// The files the dev uploaded for the BLR-1051 POT on test (2026-12-14). The
// read-only spec checks their saved state and action history; it never
// approves, rejects or creates.
//
// ==============================================================================

export type UploadedFile = {
  label: string;
  processor: 'SSS' | 'Pag-IBIG Fund';
  collectionDate: string;
  collectionFileName: string;
  // File names the UPLOAD history entry should list (AC: "both files").
  expectedUploadFiles: string[];
};

export const UPLOADED_FILES: UploadedFile[] = [
  {
    label: 'SSS 2026-10-13',
    processor: 'SSS',
    collectionDate: '2026-10-13',
    collectionFileName: 'CC261013.ALC.PAYDTL1',
    expectedUploadFiles: ['CC261013.ALC.PAYDTL1', 'RemitRep.ALC.PHP101326.xlsx'],
  },
  {
    label: 'Pag-IBIG Individual 2026-12-04',
    processor: 'Pag-IBIG Fund',
    collectionDate: '2026-12-04',
    collectionFileName: '0020261204-0011100.MCL',
    // AC 2 says "both files"; PAG-IBIG has no remit report name on the row.
    expectedUploadFiles: ['0020261204-0011100.MCL'],
  },
  {
    label: 'Pag-IBIG Employer 2026-12-04',
    processor: 'Pag-IBIG Fund',
    collectionDate: '2026-12-04',
    collectionFileName: '0020261204-0011110.MCL',
    expectedUploadFiles: ['0020261204-0011110.MCL'],
  },
];

// A rejected file from the POT (AC 6 reject).
export const REJECTED_FILE = {
  processor: 'SSS',
  collectionDate: '2026-09-17',
  collectionFileName: 'CC260917.ALC.PAYDTL1',
};

// Filter values used by the regression checks.
export const FILTER_PROCESSORS = ['SSS', 'Pag-IBIG Fund'] as const;
export const FILTER_STATUSES = [
  'APPROVED',
  'FOR APPROVAL',
  'REJECTED',
  'UPLOAD FAILED',
  'UPLOADED',
] as const;
export const FILTER_RANGE = { from: '2026-10-01', to: '2026-10-31' };

// Live upload POT (opt-in, POT_UPLOAD=1). SSS 2026-09-17 had only rejected
// files and was never uploaded (checked 2026-12-14), so uploading it doesn't
// put a duplicate on the SSS file collection server.
export const LIVE_UPLOAD = {
  processor: 'SSS',
  collectionDate: '2026-09-17',
  collectionFileName: 'CC260917.ALC.PAYDTL1',
  remitReportName: 'RemitRep.ALC.PHP091726.xlsx',
  proofOfDepositName: 'BLR-1051-qa-proof.pdf',
};

// Live PAG-IBIG upload POT (opt-in, POT_UPLOAD=1). 2026-12-03 had only a
// rejected Individual file and was never uploaded (checked 2026-12-15).
export const LIVE_UPLOAD_PAGIBIG = {
  processor: 'Pag-IBIG Fund',
  collectionDate: '2026-12-03',
};

// Live reject POT for AC 6 (opt-in, POT_UPLOAD=1). Rejecting uploads nothing.
// SSS 2026-01-20 had only a rejected file and was never uploaded (2026-12-15).
export const LIVE_REJECT = {
  processor: 'SSS',
  collectionDate: '2026-01-20',
  remarks: 'BLR-1051 QA regression: reject flow check',
};
