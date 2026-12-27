// Same public resource context and Tink envelope as the Dashboard.
import { Aes256Gcm, CipherSuite, HkdfSha256 } from '@hpke/core'
import { DhkemX25519HkdfSha256 } from '@hpke/dhkem-x25519'

export async function brokerSealer(key) {
  const set = JSON.parse(key.publicKeyset)
  const primary = set.key.find(k => k.keyId === set.primaryKeyId && k.status === 'ENABLED')
  if (!primary || primary.outputPrefixType !== 'TINK' || !Number.isInteger(primary.keyId) ||
      primary.keyId <= 0 || primary.keyId > 0xffffffff ||
      primary.keyData.typeUrl !== 'type.googleapis.com/google.crypto.tink.HpkePublicKey')
    throw Error('Unsupported keyset')
  const bytes = Buffer.from(primary.keyData.value, 'base64')
  if (bytes.at(-34) !== 26 || bytes.at(-33) !== 32) throw Error('Invalid key')
  const suite = new CipherSuite({kem:new DhkemX25519HkdfSha256(), kdf:new HkdfSha256(), aead:new Aes256Gcm()})
  const recipientPublicKey = await suite.kem.deserializePublicKey(Uint8Array.from(bytes.subarray(-32)).buffer)
  return async (resource, value) => {
    const sender = await suite.createSenderContext({recipientPublicKey,info:new TextEncoder().encode(resource)})
    const prefix = Buffer.alloc(5)
    prefix[0] = 1
    prefix.writeUInt32BE(primary.keyId,1)
    const plain = new TextEncoder().encode(value)
    try {
      return Buffer.concat([prefix,Buffer.from(sender.enc),Buffer.from(await sender.seal(plain))]).toString('base64')
    } finally { plain.fill(0) }
  }
}
