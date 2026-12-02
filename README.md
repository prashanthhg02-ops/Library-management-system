# Library-management-system
# Library Management System

A small, responsive library-management web app built with Node.js and SQLite. It has no third-party runtime dependencies.

## Requirements

- Node.js 22.5 or newer (the built-in `node:sqlite` module is used)

## Run it

```powershell
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Set the `PORT` environment variable to use another port. The SQLite database is created automatically at `data/library.db`.

## Features

- Add, edit, and remove books and members
- Track ISBN, category, contact details, and copy counts
- Check out available books and record due dates
- Return books while keeping inventory counts consistent
- View active, returned, and overdue loans on the dashboard
- Search, sort, and filter records directly in the database

Books or members with loan history cannot be deleted, preserving referential integrity. A book's total copy count cannot be reduced below the number currently on loan.

## Database design

The database schema is in [`db/schema.sql`](db/schema.sql):

- `books` stores titles and enforces valid inventory counts and unique ISBNs.
- `members` stores library members and enforces unique email addresses.
- `loans` references books and members, stores checkout/due/return dates, and preserves loan history.
- Foreign keys, check constraints, and indexes protect data integrity and support common lookups.

Checkout and return operations run in SQLite transactions so inventory and loan records stay in sync.

## Tests

```powershell
npm test
```
