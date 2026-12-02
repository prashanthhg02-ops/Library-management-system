import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { openDatabase } from '../src/database.js';
import { createServer } from '../src/server.js';

let directory;
let database;
let server;
let baseUrl;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'library-system-'));
  database = openDatabase(join(directory, 'test.db'));
  server = createServer({ database });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  database.close();
  await rm(directory, { recursive: true, force: true });
});

async function api(path, method = 'GET', body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: response.status, data: await response.json() };
}

test('the dashboard and its frontend assets are served locally', async () => {
  const page = await fetch(baseUrl);
  const html = await page.text();
  const script = await fetch(`${baseUrl}/app.js`);
  assert.equal(page.status, 200);
  assert.match(html, /Library Desk/);
  assert.equal(script.status, 200);
  assert.match(await script.text(), /api\/dashboard/);
});

test('book and member records can be created and shown on the dashboard', async () => {
  const book = await api('/api/books', 'POST', {
    title: 'The Left Hand of Darkness',
    author: 'Ursula K. Le Guin',
    category: 'Fiction',
    isbn: '9780441478125',
    totalCopies: 1
  });
  const member = await api('/api/members', 'POST', {
    name: 'Avery Reader',
    email: 'avery@example.com',
    phone: ''
  });

  assert.equal(book.status, 201);
  assert.equal(member.status, 201);
  const duplicateIsbn = await api('/api/books', 'POST', {
    title: 'Duplicate',
    author: 'Another Author',
    isbn: '9780441478125',
    totalCopies: 1
  });
  const duplicateEmail = await api('/api/members', 'POST', {
    name: 'Another Reader',
    email: 'AVERY@example.com',
    phone: ''
  });
  assert.equal(duplicateIsbn.status, 409);
  assert.equal(duplicateEmail.status, 409);
  const dashboard = await api('/api/dashboard');
  assert.equal(dashboard.data.summary.books, 1);
  assert.equal(dashboard.data.summary.members, 1);
  assert.equal(dashboard.data.books[0].availableCopies, 1);
});

test('checkout prevents over-borrowing and return restores available inventory', async () => {
  const dashboard = await api('/api/dashboard');
  const bookId = dashboard.data.books[0].id;
  const memberId = dashboard.data.members[0].id;
  const dueOn = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);

  const loan = await api('/api/loans', 'POST', { bookId, memberId, dueOn });
  assert.equal(loan.status, 201);
  const unavailable = await api('/api/loans', 'POST', { bookId, memberId, dueOn });
  assert.equal(unavailable.status, 409);

  const returned = await api(`/api/loans/${loan.data.id}/return`, 'POST', {});
  assert.equal(returned.status, 200);
  const afterReturn = await api('/api/dashboard');
  assert.equal(afterReturn.data.books[0].availableCopies, 1);
  assert.equal(afterReturn.data.summary.activeLoans, 0);
  assert.equal(afterReturn.data.loans[0].status, 'Returned');
});

test('inventory cannot be reduced below the number of copies on loan', async () => {
  const dashboard = await api('/api/dashboard');
  const bookId = dashboard.data.books[0].id;
  const memberId = dashboard.data.members[0].id;
  const dueOn = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const book = dashboard.data.books[0];
  const expand = await api(`/api/books/${bookId}`, 'PUT', {
    title: book.title,
    author: 'Ursula K. Le Guin',
    category: 'Fiction',
    isbn: book.isbn,
    totalCopies: 2
  });
  assert.equal(expand.status, 200);
  const firstLoan = await api('/api/loans', 'POST', { bookId, memberId, dueOn });
  const secondLoan = await api('/api/loans', 'POST', { bookId, memberId, dueOn });
  assert.equal(firstLoan.status, 201);
  assert.equal(secondLoan.status, 201);

  const edit = await api(`/api/books/${bookId}`, 'PUT', {
    title: 'The Left Hand of Darkness',
    author: 'Ursula K. Le Guin',
    category: 'Fiction',
    isbn: '9780441478125',
    totalCopies: 0
  });
  assert.equal(edit.status, 400);

  const tooFew = await api(`/api/books/${bookId}`, 'PUT', {
    title: 'The Left Hand of Darkness',
    author: 'Ursula K. Le Guin',
    category: 'Fiction',
    isbn: '9780441478125',
    totalCopies: 1
  });
  assert.equal(tooFew.status, 409);

  await api(`/api/loans/${firstLoan.data.id}/return`, 'POST', {});
  await api(`/api/loans/${secondLoan.data.id}/return`, 'POST', {});
});
