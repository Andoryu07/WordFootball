import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { DictionaryVerdict } from '../src/game/dictionaryService.js';

export class FakeDictionary {
  constructor() {
    this.verdicts = new Map();
    this.calls = [];
  }

  async check(word) {
    this.calls.push(word);
    const verdict = this.verdicts.get(word) ?? DictionaryVerdict.VALID;
    return { verdict, reason: verdict === DictionaryVerdict.VALID ? null : `fake ${verdict}` };
  }
}

export async function startServer({ dataFile, dictionary = new FakeDictionary(), config = {} } = {}) {
  const file = dataFile ?? path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wf-')), 'data.json');
  const instance = createApp({
    dictionary,
    config: { dataFile: file, bcryptRounds: 4, minTurnSeconds: 1, persistDebounceMs: 10, ...config }
  });
  await new Promise((resolve) => instance.server.listen(0, resolve));
  const { port } = instance.server.address();
  const baseUrl = `http://localhost:${port}`;

  async function request(method, urlPath, { token, body } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(baseUrl + urlPath, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  async function login(username, password = 'secret1') {
    await request('POST', '/api/auth/register', { body: { username, password } });
    const { body } = await request('POST', '/api/auth/login', { body: { username, password } });
    return body;
  }

  function connect(token, roomId) {
    const params = new URLSearchParams();
    if (token) params.set('token', token);
    if (roomId) params.set('roomId', roomId);
    return new TestClient(`ws://localhost:${port}/ws?${params}`);
  }

  return { ...instance, dataFile: file, dictionary, request, login, connect };
}

export class TestClient {
  constructor(url) {
    this.messages = [];
    this.waiters = [];
    this.closed = new Promise((resolve) => {
      this.ws = new WebSocket(url);
      this.ws.on('close', (code, reason) => resolve({ code, reason: reason.toString() }));
    });
    this.ws.on('message', (data) => {
      const message = JSON.parse(data.toString());
      this.messages.push(message);
      this.waiters = this.waiters.filter((waiter) => {
        if (!waiter.predicate(message)) return true;
        waiter.resolve(message);
        return false;
      });
    });
  }

  send(message) {
    this.ws.send(JSON.stringify(message));
  }

  waitFor(predicate, timeoutMs = 3000) {
    const existing = this.messages.find(predicate);
    if (existing) {
      this.messages.splice(this.messages.indexOf(existing), 1);
      return Promise.resolve(existing);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for message')), timeoutMs);
      this.waiters.push({
        predicate,
        resolve: (message) => {
          clearTimeout(timer);
          this.messages.splice(this.messages.indexOf(message), 1);
          resolve(message);
        }
      });
    });
  }

  waitForType(type, timeoutMs) {
    return this.waitFor((m) => m.type === type, timeoutMs);
  }

  waitForState(predicate, timeoutMs) {
    const safePredicate = (m) => {
      try {
        return predicate(m);
      } catch {
        return false;
      }
    };
    return this.waitFor((m) => m.type === 'room_state' && safePredicate(m), timeoutMs);
  }

  close() {
    this.ws.close();
    return this.closed;
  }
}
