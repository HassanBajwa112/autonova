import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { CITIZEN_PASSWORD, makeApp, newWallet, signInCitizen, signInStaff, STAFF_PASSWORD, uniqueCnic } from './helpers.ts';
import { LOGIN_ERROR_MESSAGE } from '@taxtron/shared';
import { sql } from '../src/db/client.ts';

describe('wallet sign-in', () => {
  it('registers a new wallet, then signs it in, with an httpOnly session cookie', async () => {
    const { app } = makeApp();
    const account = newWallet();
    const agent = request.agent(app);

    const { body: nonce } = await agent.get('/api/auth/nonce').query({ address: account.address }).expect(200);
    expect(nonce.message).toContain(account.address);
    expect(nonce.message).toContain('will not trigger a blockchain transaction');

    const signature = await account.signMessage({ message: nonce.message });
    const { body: first } = await agent.post('/api/auth/wallet').send({ address: account.address, signature }).expect(200);
    expect(first.registered).toBe(false);
    expect(first.walletProof).toEqual(expect.any(String));

    const reg = await agent
      .post('/api/auth/register')
      .send({
        walletProof: first.walletProof,
        fullName: 'Sana Malik',
        fatherName: 'Tariq Malik',
        cnic: '3520212345678', // unformatted input is normalised
        email: 'Sana@Example.com',
        phone: '+92-321-7654321',
        password: 'Secret123',
      })
      .expect(201);
    expect(reg.headers['set-cookie']?.[0]).toMatch(/taxtron_session=.*HttpOnly.*SameSite=Strict/i);
    expect(reg.body.user).toMatchObject({ cnic: '35202-1234567-8', email: 'sana@example.com', role: 'citizen' });
    expect(reg.body.user.passwordHash).toBeUndefined();

    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user.walletAddress).toBe(account.address.toLowerCase());
  });

  it('rejects a signature from a different wallet', async () => {
    const { app } = makeApp();
    const victim = newWallet();
    const attacker = newWallet();
    const { body } = await request(app).get('/api/auth/nonce').query({ address: victim.address });
    const signature = await attacker.signMessage({ message: body.message });
    await request(app).post('/api/auth/wallet').send({ address: victim.address, signature }).expect(401);
  });

  it('does not accept the same signed message twice (replay)', async () => {
    const { app } = makeApp();
    const account = newWallet();
    const { body } = await request(app).get('/api/auth/nonce').query({ address: account.address });
    const signature = await account.signMessage({ message: body.message });
    await request(app).post('/api/auth/wallet').send({ address: account.address, signature }).expect(200);
    await request(app).post('/api/auth/wallet').send({ address: account.address, signature }).expect(401);
  });

  it('rejects registration without a valid wallet proof', async () => {
    const { app } = makeApp();
    const res = await request(app)
      .post('/api/auth/register')
      .send({ walletProof: 'forged', fullName: 'Fake Person', fatherName: 'Fake Father', cnic: uniqueCnic(), email: 'f@example.com', phone: '+92-300-1234567', password: 'Secret123' })
      .expect(401);
    expect(res.body.error.code).toBe('unauthorized');
  });

  it('refuses a second account with the same CNIC, and explains why', async () => {
    const { app } = makeApp();
    const cnic = uniqueCnic();
    await signInCitizen(app, newWallet(), { cnic });
    const account = newWallet();
    const agent = request.agent(app);
    const { body: nonce } = await agent.get('/api/auth/nonce').query({ address: account.address });
    const { body: login } = await agent
      .post('/api/auth/wallet')
      .send({ address: account.address, signature: await account.signMessage({ message: nonce.message }) });
    const res = await agent
      .post('/api/auth/register')
      .send({ walletProof: login.walletProof, fullName: 'Second Person', fatherName: 'Someone Else', cnic, email: 'second@example.com', phone: '+92-300-1234567', password: 'Secret123' })
      .expect(409);
    expect(res.body.error.message).toMatch(/CNIC/);
  });

  it('validates registration fields with readable messages', async () => {
    const { app } = makeApp();
    const res = await request(app).post('/api/auth/register').send({ walletProof: 'x', cnic: '123', email: 'nope' }).expect(400);
    const fields = res.body.error.details.map((d: { field: string }) => d.field);
    expect(fields).toEqual(expect.arrayContaining(['fullName', 'cnic', 'email', 'phone', 'password']));
  });
});

describe('staff sign-in', () => {
  it('signs staff in with email and password', async () => {
    const { app } = makeApp();
    const { agent } = await signInStaff(app, 'inspector');
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user.role).toBe('inspector');
  });

  it('gives the same error for a wrong password and an unknown email', async () => {
    const { app } = makeApp();
    const { email } = await signInStaff(app, 'admin');
    const wrong = await request(app).post('/api/auth/login').send({ email, password: 'wrong password!' }).expect(401);
    const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@taxtron.local', password: STAFF_PASSWORD }).expect(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it('lets citizens log in with email and password too (SRS 4.6.1)', async () => {
    const { app } = makeApp();
    await signInCitizen(app, newWallet(), { email: 'citizen@example.com' });
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/login').send({ email: 'Citizen@Example.com', password: CITIZEN_PASSWORD }).expect(200);
    expect(res.body.user).toMatchObject({ email: 'citizen@example.com', role: 'citizen' });
    await agent.get('/api/auth/me').expect(200);
  });

  it('shows the exact SRS error for any failed login', async () => {
    const { app } = makeApp();
    await signInCitizen(app, newWallet(), { email: 'citizen@example.com' });
    const wrong = await request(app).post('/api/auth/login').send({ email: 'citizen@example.com', password: 'wrong-password1' }).expect(401);
    expect(wrong.body.error.message).toBe(LOGIN_ERROR_MESSAGE);
    expect(LOGIN_ERROR_MESSAGE).toBe('Incorrect email or password.');
  });

  it('rejects weak passwords at registration', async () => {
    const { app } = makeApp();
    const account = newWallet();
    const agent = request.agent(app);
    const { body: nonce } = await agent.get('/api/auth/nonce').query({ address: account.address });
    const { body: login } = await agent.post('/api/auth/wallet').send({ address: account.address, signature: await account.signMessage({ message: nonce.message }) });
    for (const password of ['short1', 'onlyletters', '12345678']) {
      const res = await agent.post('/api/auth/register').send({ walletProof: login.walletProof, fullName: 'Weak Pass', fatherName: 'Weak Father', cnic: uniqueCnic(), email: `${password}@example.com`, phone: '+92-300-1234567', password }).expect(400);
      expect(res.body.error.details.map((d: { field: string }) => d.field)).toContain('password');
    }
  });

  it('ends the session immediately when an account is deactivated', async () => {
    const { app } = makeApp();
    const { agent, email } = await signInStaff(app, 'inspector');
    await sql`update users set is_active = false where email = ${email}`;
    await agent.get('/api/auth/me').expect(401);
  });

  it('logs out', async () => {
    const { app } = makeApp();
    const { agent } = await signInCitizen(app);
    await agent.post('/api/auth/logout').expect(204);
    await agent.get('/api/auth/me').expect(401);
  });
});
