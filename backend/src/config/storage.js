const { Storage } = require('@google-cloud/storage')
const { gcs } = require('../../config')

let storage = null
let bucket  = null

if (gcs.hasGcs) {
  storage = new Storage({
    projectId: gcs.projectId,
    credentials: {
      client_email: gcs.clientEmail,
      private_key:  gcs.privateKey.replace(/\\n/g, '\n'),
    },
  })
  bucket = storage.bucket(gcs.bucketName)
}

module.exports = { storage, bucket, hasGcs: gcs.hasGcs }
