import COS from 'cos-nodejs-sdk-v5'

const Bucket = process.env.COS_BUCKET, Region = process.env.COS_REGION
if (!Bucket || !Region) throw new Error('COS_BUCKET and COS_REGION are required')
const cos = new COS({ SecretId: process.env.COS_SECRET_ID, SecretKey: process.env.COS_SECRET_KEY })
try { await cos.headBucket({ Bucket, Region }) }
catch (error) { if (error.statusCode !== 404) throw error; await cos.putBucket({ Bucket, Region, ACL: 'private' }) }
await cos.putBucketCors({ Bucket, Region, CORSRules: [{
  AllowedOrigin: ['https://1.15.143.94', 'https://nonomonster.cloud', 'https://www.nonomonster.cloud'],
  AllowedMethod: ['GET', 'HEAD', 'POST', 'PUT'], AllowedHeader: ['*'],
  ExposeHeader: ['ETag', 'Content-Length', 'Content-Type', 'Content-Range', 'x-cos-request-id'], MaxAgeSeconds: 600,
}] })
await cos.putBucketLifecycle({ Bucket, Region, Rules: [{ ID: 'expire-uncommitted-uploads', Status: 'Enabled', Filter: { Prefix: 'staging/' }, Expiration: { Days: 1 }, AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } }] })
console.log(JSON.stringify({ bucket: Bucket, region: Region, private: true, cors: 'site origins only', uncommittedUploadExpiryDays: 1 }))
