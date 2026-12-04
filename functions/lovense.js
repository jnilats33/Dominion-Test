'use strict';

const crypto = require('node:crypto');

const PAIRING_TTL_MS = 10 * 60 * 1000;

function hashToken(token) {
  return crypto
    .createHash('sha256')
    .update(token, 'utf8')
    .digest('hex');
}

function createPairing(now = Date.now()) {
  const token = crypto.randomBytes(32).toString('hex');

  return {
    token,
    record: {
      tokenHash: hashToken(token),
      createdAt: now,
      expiresAt: now + PAIRING_TTL_MS,
      status: 'pending'
    }
  };
}

function verifyPairing(record, token, now = Date.now()) {
  if (!record || record.status !== 'pending') return false;
  if (!Number.isFinite(record.expiresAt)) return false;
  if (now >= record.expiresAt) return false;

  if (typeof token !== 'string' ||
      !/^[a-f0-9]{64}$/.test(token)) return false;

  if (typeof record.tokenHash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(record.tokenHash)) return false;

  return crypto.timingSafeEqual(
    Buffer.from(record.tokenHash, 'hex'),
    Buffer.from(hashToken(token), 'hex')
  );
}

module.exports = {
  PAIRING_TTL_MS,
  createPairing,
  verifyPairing
};

function consumePairing(record, token, now = Date.now()) {
  if (!verifyPairing(record, token, now)) {
    return undefined;
  }

  return {
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    consumedAt: now,
    status: 'consumed'
  };
}

module.exports.consumePairing = consumePairing;

async function consumePairingAtomic(ref, token) {
  const result = await ref.transaction(current => {
    return consumePairing(current, token, Date.now());
  });

  return result.committed === true;
}

module.exports.consumePairingAtomic = consumePairingAtomic;
