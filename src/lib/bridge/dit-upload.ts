export const DIT_MULTIPART_THRESHOLD = 512 * 1024 * 1024;
export const DIT_MULTIPART_PART_SIZE = 64 * 1024 * 1024;
export const DIT_MAX_FILE_SIZE = 200 * 1024 * 1024 * 1024;
export const DIT_MULTIPART_MAX_PARTS = 10_000;

export function ditMultipartPartCount(fileSize: number) {
  if (!Number.isSafeInteger(fileSize) || fileSize <= 0) return 0;
  return Math.ceil(fileSize / DIT_MULTIPART_PART_SIZE);
}

export function ditMultipartPartSlice(fileSize: number, partNumber: number) {
  const totalParts = ditMultipartPartCount(fileSize);
  if (!Number.isSafeInteger(partNumber) || partNumber < 1 || partNumber > totalParts) {
    throw new Error("DIT multipart part number is outside the upload range");
  }
  const start = (partNumber - 1) * DIT_MULTIPART_PART_SIZE;
  return { start, end: Math.min(fileSize, start + DIT_MULTIPART_PART_SIZE) };
}

export function validateDitMultipartSize(fileSize: number) {
  if (!Number.isSafeInteger(fileSize) || fileSize < 0 || fileSize > DIT_MAX_FILE_SIZE) {
    throw new Error("A single DIT file cannot exceed 200 GiB");
  }
  if (fileSize > DIT_MULTIPART_THRESHOLD && ditMultipartPartCount(fileSize) > DIT_MULTIPART_MAX_PARTS) {
    throw new Error("DIT multipart upload exceeds OCI's 10,000-part limit");
  }
}
