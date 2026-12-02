import { createServer as createHttpServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './database.js';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const staticFiles = new Map([
  ['/', ['public/index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['public/app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['public/styles.css', 'text/css; charset=utf-8']]
]);
const maximumRequestBytes = 1024 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requiredText(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HttpError(400, `${label} is required.`);
  }
  return value.trim();
}

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new HttpError(400, `${label} must be a positive whole number.`);
  }
  return number;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

async function readJson(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > maximumRequestBytes) {
      throw new HttpError(413, 'Request body is too large.');
    }
  }
  let parsed;
  try {
    parsed = body ? JSON.parse(body) : {};
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
  return parsed;
}

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  response.end(JSON.stringify(data));
}

function getDashboard(database) {
  return {
    summary: {
      books: database.prepare('SELECT COUNT(*) AS count FROM books').get().count,
      members: database.prepare('SELECT COUNT(*) AS count FROM members').get().count,
      activeLoans: database.prepare(
        'SELECT COUNT(*) AS count FROM loans WHERE returned_on IS NULL'
      ).get().count,
      overdueLoans: database.prepare(
        "SELECT COUNT(*) AS count FROM loans WHERE returned_on IS NULL AND due_on < date('now')"
      ).get().count
    },
    books: database.prepare(`
      SELECT id, title, author, isbn, category, total_copies AS totalCopies,
             available_copies AS availableCopies
      FROM books ORDER BY title COLLATE NOCASE
    `).all(),
    members: database.prepare(`
      SELECT id, name, email, phone FROM members ORDER BY name COLLATE NOCASE
    `).all(),
    loans: database.prepare(`
      SELECT loans.id, loans.book_id AS bookId, books.title AS bookTitle,
             loans.member_id AS memberId, members.name AS memberName,
             loans.borrowed_on AS borrowedOn, loans.due_on AS dueOn,
             loans.returned_on AS returnedOn,
             CASE
               WHEN loans.returned_on IS NOT NULL THEN 'Returned'
               WHEN loans.due_on < date('now') THEN 'Overdue'
               ELSE 'Active'
             END AS status
      FROM loans
      JOIN books ON books.id = loans.book_id
      JOIN members ON members.id = loans.member_id
      ORDER BY loans.borrowed_on DESC, loans.id DESC
    `).all()
  };
}

function createBook(database, input) {
  const title = requiredText(input.title, 'Title');
  const author = requiredText(input.author, 'Author');
  const isbn = typeof input.isbn === 'string' ? input.isbn.trim() : '';
  const category = typeof input.category === 'string' && input.category.trim()
    ? input.category.trim()
    : 'General';
  const totalCopies = positiveInteger(input.totalCopies, 'Total copies');
  const result = database.prepare(`
    INSERT INTO books (title, author, isbn, category, total_copies, available_copies)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(title, author, isbn || null, category, totalCopies, totalCopies);
  return Number(result.lastInsertRowid);
}

function updateBook(database, id, input) {
  const title = requiredText(input.title, 'Title');
  const author = requiredText(input.author, 'Author');
  const isbn = typeof input.isbn === 'string' ? input.isbn.trim() : '';
  const category = typeof input.category === 'string' && input.category.trim()
    ? input.category.trim()
    : 'General';
  const totalCopies = positiveInteger(input.totalCopies, 'Total copies');
  const book = database.prepare(
    'SELECT total_copies, available_copies FROM books WHERE id = ?'
  ).get(id);
  if (!book) throw new HttpError(404, 'Book not found.');

  const checkedOut = book.total_copies - book.available_copies;
  if (totalCopies < checkedOut) {
    throw new HttpError(409, `At least ${checkedOut} total copies are needed while books are on loan.`);
  }
  database.prepare(`
    UPDATE books
    SET title = ?, author = ?, isbn = ?, category = ?, total_copies = ?,
        available_copies = ?
    WHERE id = ?
  `).run(title, author, isbn || null, category, totalCopies, totalCopies - checkedOut, id);
}

function createMember(database, input) {
  const name = requiredText(input.name, 'Name');
  const email = requiredText(input.email, 'Email').toLowerCase();
  const phone = typeof input.phone === 'string' ? input.phone.trim() : '';
  const result = database.prepare(
    'INSERT INTO members (name, email, phone) VALUES (?, ?, ?)'
  ).run(name, email, phone);
  return Number(result.lastInsertRowid);
}

function updateMember(database, id, input) {
  const name = requiredText(input.name, 'Name');
  const email = requiredText(input.email, 'Email').toLowerCase();
  const phone = typeof input.phone === 'string' ? input.phone.trim() : '';
  const result = database.prepare(
    'UPDATE members SET name = ?, email = ?, phone = ? WHERE id = ?'
  ).run(name, email, phone, id);
  if (result.changes === 0) throw new HttpError(404, 'Member not found.');
}

function createLoan(database, input) {
  const bookId = positiveInteger(input.bookId, 'Book');
  const memberId = positiveInteger(input.memberId, 'Member');
  const dueOn = input.dueOn;
  const borrowedOn = new Date().toISOString().slice(0, 10);
  if (!validDate(dueOn) || dueOn < borrowedOn) {
    throw new HttpError(400, 'Due date must be today or a valid future date.');
  }

  database.exec('BEGIN IMMEDIATE');
  try {
    const book = database.prepare(
      'SELECT available_copies FROM books WHERE id = ?'
    ).get(bookId);
    if (!book) throw new HttpError(404, 'Book not found.');
    if (book.available_copies < 1) {
      throw new HttpError(409, 'No copies of this book are currently available.');
    }
    const member = database.prepare('SELECT id FROM members WHERE id = ?').get(memberId);
    if (!member) throw new HttpError(404, 'Member not found.');

    database.prepare(
      'UPDATE books SET available_copies = available_copies - 1 WHERE id = ?'
    ).run(bookId);
    const loan = database.prepare(`
      INSERT INTO loans (book_id, member_id, borrowed_on, due_on)
      VALUES (?, ?, ?, ?)
    `).run(bookId, memberId, borrowedOn, dueOn);
    database.exec('COMMIT');
    return Number(loan.lastInsertRowid);
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

function returnLoan(database, id) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const loan = database.prepare(
      'SELECT book_id, returned_on FROM loans WHERE id = ?'
    ).get(id);
    if (!loan) throw new HttpError(404, 'Loan not found.');
    if (loan.returned_on) throw new HttpError(409, 'This loan has already been returned.');

    database.prepare(
      'UPDATE loans SET returned_on = ? WHERE id = ?'
    ).run(new Date().toISOString().slice(0, 10), id);
    database.prepare(
      'UPDATE books SET available_copies = available_copies + 1 WHERE id = ?'
    ).run(loan.book_id);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

function positiveId(value) {
  if (!/^[1-9]\d*$/.test(value)) throw new HttpError(400, 'Invalid record ID.');
  const id = Number(value);
  if (!Number.isSafeInteger(id)) throw new HttpError(400, 'Invalid record ID.');
  return id;
}

async function serveStatic(pathname, response) {
  const asset = staticFiles.get(pathname);
  if (!asset) return false;
  const [relativePath, contentType] = asset;
  const content = await readFile(resolve(projectRoot, relativePath));
  response.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(content);
  return true;
}

export function createServer({ database = openDatabase() } = {}) {
  return createHttpServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (request.method === 'GET' && await serveStatic(url.pathname, response)) return;

      if (request.method === 'GET' && url.pathname === '/api/dashboard') {
        return sendJson(response, 200, getDashboard(database));
      }

      const body = request.method === 'POST' || request.method === 'PUT'
        ? await readJson(request)
        : {};
      let match;

      if (request.method === 'POST' && url.pathname === '/api/books') {
        return sendJson(response, 201, { id: createBook(database, body) });
      }
      if (request.method === 'PUT' && (match = url.pathname.match(/^\/api\/books\/([^/]+)$/))) {
        updateBook(database, positiveId(match[1]), body);
        return sendJson(response, 200, { ok: true });
      }
      if (request.method === 'DELETE' && (match = url.pathname.match(/^\/api\/books\/([^/]+)$/))) {
        const id = positiveId(match[1]);
        const history = database.prepare(
          'SELECT COUNT(*) AS count FROM loans WHERE book_id = ?'
        ).get(id).count;
        if (history > 0) throw new HttpError(409, 'Books with loan history cannot be deleted.');
        const result = database.prepare('DELETE FROM books WHERE id = ?').run(id);
        if (result.changes === 0) throw new HttpError(404, 'Book not found.');
        return sendJson(response, 200, { ok: true });
      }
      if (request.method === 'POST' && url.pathname === '/api/members') {
        return sendJson(response, 201, { id: createMember(database, body) });
      }
      if (request.method === 'PUT' && (match = url.pathname.match(/^\/api\/members\/([^/]+)$/))) {
        updateMember(database, positiveId(match[1]), body);
        return sendJson(response, 200, { ok: true });
      }
      if (request.method === 'DELETE' && (match = url.pathname.match(/^\/api\/members\/([^/]+)$/))) {
        const id = positiveId(match[1]);
        const loans = database.prepare(
          'SELECT COUNT(*) AS count FROM loans WHERE member_id = ?'
        ).get(id).count;
        if (loans > 0) throw new HttpError(409, 'Members with loan history cannot be deleted.');
        const result = database.prepare('DELETE FROM members WHERE id = ?').run(id);
        if (result.changes === 0) throw new HttpError(404, 'Member not found.');
        return sendJson(response, 200, { ok: true });
      }
      if (request.method === 'POST' && url.pathname === '/api/loans') {
        return sendJson(response, 201, { id: createLoan(database, body) });
      }
      if (request.method === 'POST' && (match = url.pathname.match(/^\/api\/loans\/([^/]+)\/return$/))) {
        returnLoan(database, positiveId(match[1]));
        return sendJson(response, 200, { ok: true });
      }

      throw new HttpError(404, 'Not found.');
    } catch (error) {
      if (error instanceof HttpError) {
        return sendJson(response, error.status, { error: error.message });
      }
      if (Number.isInteger(error.errcode) && (error.errcode & 0xff) === 19) {
        return sendJson(response, 409, {
          error: 'The change conflicts with existing records or violates a database constraint.'
        });
      }
      console.error(error);
      return sendJson(response, 500, { error: 'An unexpected server error occurred.' });
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const server = createServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Library Management System running at http://127.0.0.1:${port}`);
  });
}
