const WebSocket = require('ws');
const http = require('node:http');
const request = require('supertest');
const { app } = require('../server');
const auth = require('../auth');
const ipWhitelist = require('../ipWhitelist');
const { setupTerminalWebSocket } = require('../terminalWs');
const terminalSessions = require('../terminalSessions');
const auditLogger = require('../auditLogger');

describe('Enterprise Terminal WebSocket & PTY Session Integration', () => {
  let testHttpServer;
  let serverPort;
  const authHeader = { Authorization: 'Bearer test-token' };

  beforeAll((done) => {
    testHttpServer = http.createServer(app);
    setupTerminalWebSocket(testHttpServer, auth, ipWhitelist);
    testHttpServer.listen(0, '127.0.0.1', () => {
      serverPort = testHttpServer.address().port;
      done();
    });
  });

  afterEach(() => {
    delete process.env.MAX_TERMINAL_SESSIONS;
    terminalSessions.destroyAllSessions();
  });

  afterAll((done) => {
    terminalSessions.destroyAllSessions();
    if (testHttpServer) {
      try { testHttpServer.closeAllConnections?.(); } catch {}
      testHttpServer.close(done);
    } else {
      done();
    }
  });

  test('Spins up mock WebSocket client, authenticates via Sec-WebSocket-Protocol (no ?token=), echoes nexus-terminal subprotocol, and tracks PTY session', (done) => {
    const wsUrl = `ws://127.0.0.1:${serverPort}/api/terminal/ws?cols=80&rows=24&title=jest-subprotocol-test`;
    const client = new WebSocket(wsUrl, ['nexus-terminal', 'test-token']);

    client.on('open', () => {
      try {
        expect(client.protocol).toBe('nexus-terminal');
      } catch (err) {
        client.close();
        return done(err);
      }

      setTimeout(() => {
        try {
          const sessions = terminalSessions.listSessions();
          expect(Array.isArray(sessions)).toBe(true);
          expect(sessions.length).toBeGreaterThanOrEqual(1);

          const activeSession = sessions.find((s) => s.title === 'jest-subprotocol-test');
          expect(activeSession).toBeDefined();
          expect(activeSession.id).toBeDefined();
          expect(activeSession.cols).toBe(80);
          expect(activeSession.rows).toBe(24);
          expect(activeSession.isAlive).toBe(true);

          client.close();
          terminalSessions.destroySession(activeSession.id);
          done();
        } catch (err) {
          client.close();
          done(err);
        }
      }, 250);
    });

    client.on('error', (err) => {
      done(err);
    });
  });

  test('Backward compatibility: still accepts ?token= query param and rejects invalid tokens with HTTP 401', (done) => {
    const wsUrl = `ws://127.0.0.1:${serverPort}/api/terminal/ws?token=invalid-unauthorized-token`;
    const client = new WebSocket(wsUrl);

    client.on('unexpected-response', (req, res) => {
      expect(res.statusCode).toBe(401);
      done();
    });

    client.on('error', () => {
      // Handshake rejection is expected
    });

    client.on('open', () => {
      client.close();
      done(new Error('Connection should have been rejected by upgrade gatekeeper'));
    });
  });

  test('Enforces MAX_TERMINAL_SESSIONS cap across REST and WebSocket creation', async () => {
    process.env.MAX_TERMINAL_SESSIONS = '2';

    const res1 = await request(app)
      .post('/api/terminal/sessions')
      .set(authHeader)
      .send({ title: 'cap-test-1', cols: 80, rows: 24 });
    expect(res1.status).toBe(200);

    const res2 = await request(app)
      .post('/api/terminal/sessions')
      .set(authHeader)
      .send({ title: 'cap-test-2', cols: 80, rows: 24 });
    expect(res2.status).toBe(200);

    // 3rd REST session must be rejected with 429
    const res3 = await request(app)
      .post('/api/terminal/sessions')
      .set(authHeader)
      .send({ title: 'cap-test-3', cols: 80, rows: 24 });
    expect(res3.status).toBe(429);
    expect(res3.body.error).toContain('Maximum concurrent terminal sessions (2) reached');

    // 3rd WebSocket session must receive MAX_SESSIONS_REACHED error and close with 4029
    await new Promise((resolve, reject) => {
      const wsUrl = `ws://127.0.0.1:${serverPort}/api/terminal/ws?sessionId=cap-ws-overflow`;
      const client = new WebSocket(wsUrl, ['nexus-terminal', 'test-token']);
      let receivedErrMsg = null;

      client.on('message', (raw) => {
        try {
          const parsed = JSON.parse(raw.toString());
          if (parsed.type === 'error') receivedErrMsg = parsed;
        } catch {}
      });

      client.on('close', (code) => {
        try {
          expect(code).toBe(4029);
          expect(receivedErrMsg?.code).toBe('MAX_SESSIONS_REACHED');
          resolve();
        } catch (err) {
          reject(err);
        }
      });

      client.on('error', reject);
    });
  });

  test('destroyAllSessions cleans up all active PTYs and DELETE /api/terminal/sessions/:id logs TERMINAL_SESSION_KILL', async () => {
    const logSpy = jest.spyOn(auditLogger, 'logEvent');

    const s1 = terminalSessions.createSession({ title: 'cleanup-1' });
    const s2 = terminalSessions.createSession({ title: 'cleanup-2' });
    expect(terminalSessions.listSessions().length).toBe(2);

    // Kill s1 via REST API -> verify TERMINAL_SESSION_KILL audit log
    const delRes = await request(app)
      .delete(`/api/terminal/sessions/${s1.id}`)
      .set(authHeader);

    expect(delRes.status).toBe(200);
    expect(delRes.body.killed).toBe(true);
    expect(terminalSessions.getSession(s1.id)).toBeNull();
    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'TERMINAL_SESSION_KILL',
        targetResource: s1.id
      })
    );

    // Destroy remaining via destroyAllSessions()
    const destroyedCount = terminalSessions.destroyAllSessions();
    expect(destroyedCount).toBe(1);
    expect(terminalSessions.getSession(s2.id)).toBeNull();
    expect(terminalSessions.listSessions().length).toBe(0);

    logSpy.mockRestore();
  });

  test('Protects built-in system presets from deletion (HTTP 403)', async () => {
    const listRes = await request(app)
      .get('/api/terminal/presets')
      .set(authHeader);
    expect(listRes.status).toBe(200);
    const defaultPreset = (listRes.body.presets || []).find((p) => p.is_default === 1);
    expect(defaultPreset).toBeDefined();

    const delRes = await request(app)
      .delete(`/api/terminal/presets/${defaultPreset.id}`)
      .set(authHeader);
    expect(delRes.status).toBe(403);
    expect(delRes.body.error).toContain('Built-in system presets cannot be deleted');
  });
});
