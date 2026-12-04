'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  PAIRING_TTL_MS,
  createPairing,
  verifyPairing
} = require('../functions/lovense.js');

test('L01: Unique random pairing tokens', () => {
  const a = createPairing();
  const b = createPairing();
  assert.notEqual(a.token, b.token);
  assert.equal(a.token.length, 64);
});

test('L02: Raw token is not stored in record', () => {
  const { token, record } = createPairing();
  assert.equal(JSON.stringify(record).includes(token), false);
});

test('L03: Valid token accepted', () => {
  const { token, record } = createPairing(1000);
  assert.equal(verifyPairing(record, token, 1001), true);
});

test('L04: Wrong token rejected', () => {
  const { record } = createPairing(1000);
  assert.equal(
    verifyPairing(record, '0'.repeat(64), 1001), false
  );
});

test('L05: Expired token rejected', () => {
  const { token, record } = createPairing(1000);
  assert.equal(
    verifyPairing(record, token, 1000 + PAIRING_TTL_MS),
    false
  );
});

test('L06: Consumed token rejected', () => {
  const { token, record } = createPairing(1000);
  record.status = 'consumed';
  assert.equal(verifyPairing(record, token, 1001), false);
});

test('L07: Revoked pairing rejected', () => {
  const { token, record } = createPairing(1000);
  record.status = 'revoked';
  assert.equal(verifyPairing(record, token, 1001), false);
});

test('L08: Malformed input rejected', () => {
  const { record } = createPairing();
  for (const value of [null, undefined, {}, '', 'abc']) {
    assert.equal(verifyPairing(record, value), false);
  }
  assert.equal(verifyPairing(null, 'abc'), false);
});

const { consumePairing } = require('../functions/lovense.js');

test('L09: Valid pairing can be consumed', () => {
  const { token, record } = createPairing(1000);
  const result = consumePairing(record, token, 1001);

  assert.equal(result.status, 'consumed');
  assert.equal(result.consumedAt, 1001);
});

test('L10: Consumed pairing cannot be reused', () => {
  const { token, record } = createPairing(1000);
  const result = consumePairing(record, token, 1001);

  assert.equal(
    consumePairing(result, token, 1002),
    undefined
  );
});

test('L11: Invalid token cannot consume pairing', () => {
  const { record } = createPairing(1000);

  assert.equal(
    consumePairing(record, '0'.repeat(64), 1001),
    undefined
  );
  assert.equal(record.status, 'pending');
});

test('L12: Consumed record contains no token hash', () => {
  const { token, record } = createPairing(1000);
  const result = consumePairing(record, token, 1001);

  assert.equal('tokenHash' in result, false);
  assert.equal('token' in result, false);
});

test('L13: Original record remains unchanged', () => {
  const { token, record } = createPairing(1000);
  const before = JSON.stringify(record);

  consumePairing(record, token, 1001);

  assert.equal(JSON.stringify(record), before);
});

const { consumePairingAtomic } = require('../functions/lovense.js');

function mockRef(initial) {
  let state = initial;

  return {
    async transaction(update) {
      const next = update(state);

      if (next === undefined) {
        return { committed: false };
      }

      state = next;
      return { committed: true };
    }
  };
}

test('L14: Valid atomic consumption succeeds', async () => {
  const { token, record } = createPairing();
  const ref = mockRef(record);

  assert.equal(await consumePairingAtomic(ref, token), true);
});

test('L15: Invalid atomic consumption fails', async () => {
  const { record } = createPairing();
  const ref = mockRef(record);

  assert.equal(
    await consumePairingAtomic(ref, '0'.repeat(64)),
    false
  );
});

test('L16: Duplicate consumption is rejected', async () => {
  const { token, record } = createPairing();
  const ref = mockRef(record);

  const results = await Promise.all([
    consumePairingAtomic(ref, token),
    consumePairingAtomic(ref, token)
  ]);

  assert.equal(results.filter(Boolean).length, 1);
});

const { requestQrCode } = require('../functions/lovense.js');

function qrTestOptions(fetchImpl) {
  return {
    developerToken: 'test-secret',
    uid: 'test-user',
    uname: 'Dominion TEST',
    token: 'test-pairing-token',
    fetchImpl
  };
}

test('L17: QR request uses documented API parameters', async () => {
  const result = await requestQrCode(qrTestOptions(
    async (url, options) => {
      assert.equal(url,
        'https://api.lovense-api.com/api/lan/getQrCode');
      assert.equal(options.method, 'POST');

      const body = JSON.parse(options.body);
      assert.equal(body.token, 'test-secret');
      assert.equal(body.uid, 'test-user');
      assert.equal(body.utoken, 'test-pairing-token');
      assert.equal(body.v, 2);

      return {
        ok: true,
        json: async () => ({
          code: 0,
          result: true,
          data: { qr: 'https://test2.lovense.com/qr.jpg' }
        })
      };
    }
  ));

  assert.equal(result.qr,
    'https://test2.lovense.com/qr.jpg');
  assert.equal(Object.keys(result).length, 1);
});

test('L18: HTTP errors are rejected', async () => {
  await assert.rejects(
    requestQrCode(qrTestOptions(async () => ({
      ok: false
    }))),
    /Lovense HTTP error/
  );
});

test('L19: API errors are rejected', async () => {
  await assert.rejects(
    requestQrCode(qrTestOptions(async () => ({
      ok: true,
      json: async () => ({ code: 1, result: false })
    }))),
    /Lovense QR request failed/
  );
});

test('L20: Untrusted QR URLs are rejected', async () => {
  await assert.rejects(
    requestQrCode(qrTestOptions(async () => ({
      ok: true,
      json: async () => ({
        code: 0,
        result: true,
        data: { qr: 'https://example.org/qr.jpg' }
      })
    }))),
    /Invalid QR URL/
  );
});

const { parsePairingCallback } =
  require('../functions/lovense.js');

function callbackFixture() {
  return {
    uid: 'dominion-test-daisy',
    utoken: 'a'.repeat(64),
    toys: {
      example: {
        id: 'example',
        name: 'lush',
        status: 1
      }
    },
    domain: 'example.lovense.club',
    httpsPort: '34568',
    platform: 'android'
  };
}

test('L21: Valid callback format accepted', () => {
  const result = parsePairingCallback(callbackFixture());
  assert.equal(result.devices.length, 1);
  assert.equal(result.devices[0].model, 'lush');
  assert.equal(result.devices[0].reportedConnected, true);
});

test('L22: Unknown user rejected', () => {
  const body = callbackFixture();
  body.uid = 'unknown';
  assert.equal(parsePairingCallback(body), null);
});

test('L23: Malformed token rejected', () => {
  const body = callbackFixture();
  body.utoken = 'invalid';
  assert.equal(parsePairingCallback(body), null);
});

test('L24: Malformed device data rejected', () => {
  const body = callbackFixture();
  body.toys = [];
  assert.equal(parsePairingCallback(body), null);
});

test('L25: Unnecessary network data discarded', () => {
  const result = parsePairingCallback(callbackFixture());
  assert.equal('domain' in result, false);
  assert.equal('httpsPort' in result, false);
  assert.equal('id' in result.devices[0], false);
});

test('L26: Invalid device status rejected', () => {
  const body = callbackFixture();
  body.toys.example.status = 99;
  assert.equal(parsePairingCallback(body), null);
});

const {
  completePairing,
  revokePairing,
  publicPairingStatus
} = require('../functions/lovense.js');

function completionFixture() {
  const { token, record } = createPairing();
  const body = callbackFixture();
  body.utoken = token;

  return {
    record,
    callback: parsePairingCallback(body)
  };
}

test('L27: Valid pairing completion stores devices', () => {
  const { record, callback } = completionFixture();
  const result = completePairing(record, callback);
  assert.equal(result.status, 'consumed');
  assert.equal(result.devices[0].model, 'lush');
  assert.equal(result.devices[0].reportedConnected, true);
});

test('L28: Completed pairing cannot be replayed', () => {
  const { record, callback } = completionFixture();
  const completed = completePairing(record, callback);
  assert.equal(
    completePairing(completed, callback), undefined
  );
});

test('L29: Revoked pairing cannot be restored', () => {
  const { record, callback } = completionFixture();
  const revoked = revokePairing(record);
  assert.equal(
    completePairing(revoked, callback), undefined
  );
});

test('L30: Expired pairing cannot be completed', () => {
  const { record, callback } = completionFixture();
  assert.equal(
    completePairing(record, callback, record.expiresAt),
    undefined
  );
});

test('L31: Completion removes verification token hash', () => {
  const { record, callback } = completionFixture();
  const completed = completePairing(record, callback);
  assert.equal('tokenHash' in completed, false);
  assert.equal('token' in completed, false);
});

test('L32: Public status does not expose token hash', () => {
  const { record } = completionFixture();
  const status = publicPairingStatus(record);
  assert.equal(status.status, 'pending');
  assert.equal('tokenHash' in status, false);
});

test('L33: Completed pairing exposes reported devices', () => {
  const { record, callback } = completionFixture();
  const completed = completePairing(record, callback);
  const status = publicPairingStatus(completed);
  assert.equal(status.status, 'paired');
  assert.equal(status.devices.length, 1);
});

test('L34: Revocation removes device information', () => {
  const { record, callback } = completionFixture();
  const completed = completePairing(record, callback);
  const revoked = revokePairing(completed);
  assert.equal('devices' in revoked, false);
  assert.equal(
    publicPairingStatus(revoked).status, 'unpaired'
  );
});
