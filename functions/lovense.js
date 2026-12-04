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

const LOVENSE_QR_URL =
  'https://api.lovense-api.com/api/lan/getQrCode';

async function requestQrCode({
  developerToken,
  uid,
  uname,
  token,
  fetchImpl = globalThis.fetch
}) {
  if (!developerToken || !uid || !token) {
    throw new Error('Missing pairing parameters');
  }

  const response = await fetchImpl(LOVENSE_QR_URL, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json'
    },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      token: developerToken,
      uid,
      uname,
      utoken: token,
      v: 2
    })
  });

  if (!response.ok) {
    throw new Error('Lovense HTTP error');
  }

  const result = await response.json();

  if (result.code !== 0 ||
      result.result !== true ||
      typeof result.data?.qr !== 'string') {
    throw new Error('Lovense QR request failed');
  }

  const qr = new URL(result.data.qr);

  if (qr.protocol !== 'https:' ||
      qr.username || qr.password ||
      !(qr.hostname === 'lovense.com' ||
        qr.hostname.endsWith('.lovense.com'))) {
    throw new Error('Invalid QR URL');
  }

  return { qr: qr.href };
}

module.exports.requestQrCode = requestQrCode;
