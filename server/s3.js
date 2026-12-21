// The S3 client plus a few helpers for small JSON files.
import { S3Client, GetObjectCommand, PutObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';

const { AWS_REGION, S3_BUCKET, S3_ENDPOINT } = process.env;

if (!AWS_REGION || !S3_BUCKET) {
  console.error('Missing AWS_REGION or S3_BUCKET. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

export const BUCKET = S3_BUCKET;

// S3_ENDPOINT is optional; only set it to test against a local S3-compatible server.
export const s3 = new S3Client({
  region: AWS_REGION,
  ...(S3_ENDPOINT ? { endpoint: S3_ENDPOINT, forcePathStyle: true } : {}),
});

export const isConflict = (err) => [409, 412].includes(err?.$metadata?.httpStatusCode);

export async function getJson(key) {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    return JSON.parse(await res.Body.transformToString());
  } catch (err) {
    if (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) return null;
    throw err;
  }
}

/** onlyIfMissing: S3 refuses (409/412) if the key already exists. */
export async function putJson(key, value, { onlyIfMissing = false } = {}) {
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: JSON.stringify(value),
      ContentType: 'application/json',
      ...(onlyIfMissing ? { IfNoneMatch: '*' } : {}),
    }),
  );
}

export async function listObjects(prefix) {
  const objects = [];
  let ContinuationToken;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, ContinuationToken }));
    objects.push(...(page.Contents ?? []));
    ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (ContinuationToken);
  return objects;
}
