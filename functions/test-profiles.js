'use strict';

const { createHash } = require('node:crypto');

const FIELDS = Object.freeze({
  bio: 2000, motto: 250, firstName: 250, birthDate: 10, gender: ['Weiblich', 'Männlich', 'Divers', 'Keine Angabe'],
  city: 250, height: 3, eyeColor: ['Braun', 'Blau', 'Grün', 'Grau', 'Haselnuss', 'Andere'],
  hairColor: ['Blond', 'Braun', 'Grau', 'Schwarz', 'Rot', 'Haselnuss', 'Andere'],
  relationshipStatus: ['Single', 'In einer Beziehung', 'Verheiratet', 'Andere'],
  lookingFor: ['Ja', 'Nein', 'Keine Angabe'], occupation: 250, languages: 250, interests: 2000, hobbies: 2000
});

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function profileFields(profile, own) {
  const view = {};
  for (const key of Object.keys(FIELDS)) {
    const field = profile?.fields?.[key];
    // Older rows can be plain strings or have no visibility. Treat them as private.
    const value = typeof field === 'string' ? field : field?.value;
    if (typeof value !== 'string') continue;
    const visibility = field?.visibility === 'partner' ? 'partner' : 'private';
    if (own || visibility === 'partner') view[key] = { value, visibility };
  }
  return view;
}

function readProfile(profile, own) {
  if (!own) return { fields: profileFields(profile, false) };
  const revision = profile?.revision ?? 0;
  if (!Number.isSafeInteger(revision) || revision < 0 || (profile != null && !record(profile)) ||
      (profile?.fields != null && !record(profile.fields))) throw Error('Invalid stored profile');
  return { revision, fields: profileFields(profile, true) };
}

function validValue(key, value, today) {
  const limit = FIELDS[key];
  if (typeof value !== 'string' || value.includes('\0')) return false;
  if (value === '') return true;
  if (Array.isArray(limit)) return limit.includes(value);
  if (value.length > limit) return false;
  if (key === 'height') return /^[1-9]\d{0,2}$/.test(value) && Number(value) <= 300;
  if (key === 'birthDate') {
    const date = new Date(value + 'T00:00:00Z');
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value && value <= today;
  }
  return true;
}

function profilePatch(data, today) {
  if (!record(data) || Object.keys(data).length !== 3 ||
      !Number.isSafeInteger(data.revision) || data.revision < 0 || data.revision >= Number.MAX_SAFE_INTEGER ||
      typeof data.operation !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(data.operation) ||
      !record(data.fields) || !Object.keys(data.fields).length) return null;
  const fields = {};
  for (const key of Object.keys(data.fields).sort()) {
    const field = data.fields[key];
    if (!Object.hasOwn(FIELDS, key) || !record(field) || Object.keys(field).length !== 2 ||
        !['private', 'partner'].includes(field.visibility) || !validValue(key, field.value, today)) return null;
    fields[key] = { value: field.value, visibility: field.visibility };
  }
  const digest = createHash('sha256').update(JSON.stringify([data.revision, fields])).digest('hex');
  return { revision: data.revision, operation: data.operation, digest, fields };
}

async function saveProfile(ref, patch) {
  const existing = (await ref.get()).exists();
  const result = await ref.transaction(current => {
    // RTDB may first offer a null local value. A null compare-and-set
    // lets the SDK obtain the server value without resurrecting a removed profile.
    if (current == null && (existing || patch.revision > 0)) return null;
    const revision = current?.revision ?? 0;
    if (current?.operation === patch.operation || revision !== patch.revision ||
        !Number.isSafeInteger(revision) || (current != null && !record(current)) ||
        (current?.fields != null && !record(current.fields))) return;
    return {
      ...current,
      fields: { ...current?.fields, ...patch.fields },
      revision: revision + 1,
      operation: patch.operation,
      digest: patch.digest
    };
  }, undefined, false);
  const saved = result.snapshot.val();
  // A retry after a lost response only acknowledges the exact previous write.
  if (saved?.operation !== patch.operation || saved?.digest !== patch.digest ||
      saved.revision !== patch.revision + 1) return null;
  return readProfile(saved, true);
}

module.exports = { profilePatch, readProfile, saveProfile };
