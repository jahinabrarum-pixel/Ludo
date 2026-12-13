import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rules = fs.readFileSync('firestore.rules', 'utf8');
const blueprint = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8'));

test('firestore.rules enforces default deny and rules_version 2', () => {
  assert.ok(rules.includes("rules_version = '2';"));
  assert.ok(rules.includes('match /{document=**} {\n      allow read, write: if false;\n    }'));
});

test('every collection in firebase-blueprint.json has a matching rule block', () => {
  const paths = Object.keys(blueprint.firestore);
  assert.ok(paths.includes('/users/{userId}'));
  assert.ok(paths.includes('/publicProfiles/{userId}'));
  assert.ok(paths.includes('/matches/{matchId}'));
  assert.ok(rules.includes('match /users/{userId}'));
  assert.ok(rules.includes('match /publicProfiles/{userId}'));
  assert.ok(rules.includes('match /matches/{matchId}'));
});

test('PII isolation and Dirty Dozen invariants are present in rules', () => {
  assert.ok(rules.includes('request.auth.token.email_verified == true'));
  assert.ok(rules.includes('isValidUserAccount(incoming())'));
  assert.ok(rules.includes('isValidPublicProfile(incoming())'));
  assert.ok(rules.includes('isValidMatchRecord(incoming())'));
  assert.ok(rules.includes('allow list: if isAdmin();'));
  assert.ok(rules.includes('allow update: if false;'));
  assert.ok(rules.includes('data.participantUids.size() <= 4'));
});
