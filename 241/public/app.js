const notice = document.querySelector('#notice');
let library = { books: [], members: [], loans: [], summary: {} };
let noticeTimer;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function localDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'
  }).format(new Date(`${value}T00:00:00.000Z`));
}

function showNotice(message, isError = false) {
  clearTimeout(noticeTimer);
  notice.textContent = message;
  notice.classList.toggle('notice-error', isError);
  notice.classList.add('notice-visible');
  noticeTimer = setTimeout(() => notice.classList.remove('notice-visible'), 3800);
}

async function request(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers }
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
  return result;
}

function renderBooks() {
  const body = document.querySelector('#books-table');
  document.querySelector('#book-list-count').textContent =
    `${library.books.length} ${library.books.length === 1 ? 'title' : 'titles'}`;
  document.querySelector('#books-empty').classList.toggle('hidden', library.books.length > 0);
  body.innerHTML = library.books.map(book => `
    <tr>
      <td><strong>${escapeHtml(book.title)}</strong><span class="cell-subtitle">${escapeHtml(book.author)} · ${escapeHtml(book.category)}</span></td>
      <td><span class="availability ${book.availableCopies === 0 ? 'unavailable' : ''}">${book.availableCopies} / ${book.totalCopies}</span></td>
      <td class="row-actions">
        <button class="icon-button" type="button" data-edit-book="${book.id}" aria-label="Edit ${escapeHtml(book.title)}">Edit</button>
        <button class="icon-button danger-text" type="button" data-delete-book="${book.id}" aria-label="Delete ${escapeHtml(book.title)}">Delete</button>
      </td>
    </tr>`).join('');
}

function renderMembers() {
  const body = document.querySelector('#members-table');
  document.querySelector('#member-list-count').textContent =
    `${library.members.length} ${library.members.length === 1 ? 'member' : 'members'}`;
  document.querySelector('#members-empty').classList.toggle('hidden', library.members.length > 0);
  body.innerHTML = library.members.map(member => `
    <tr>
      <td><strong>${escapeHtml(member.name)}</strong><span class="cell-subtitle">${escapeHtml(member.email)}</span></td>
      <td>${escapeHtml(member.phone || '—')}</td>
      <td class="row-actions">
        <button class="icon-button" type="button" data-edit-member="${member.id}" aria-label="Edit ${escapeHtml(member.name)}">Edit</button>
        <button class="icon-button danger-text" type="button" data-delete-member="${member.id}" aria-label="Delete ${escapeHtml(member.name)}">Delete</button>
      </td>
    </tr>`).join('');
}

function renderLoans() {
  const body = document.querySelector('#loans-table');
  document.querySelector('#loan-list-count').textContent =
    `${library.loans.length} ${library.loans.length === 1 ? 'record' : 'records'}`;
  document.querySelector('#loans-empty').classList.toggle('hidden', library.loans.length > 0);
  body.innerHTML = library.loans.map(loan => `
    <tr>
      <td><strong>${escapeHtml(loan.bookTitle)}</strong><span class="cell-subtitle">Borrowed by ${escapeHtml(loan.memberName)}</span></td>
      <td>${formatDate(loan.borrowedOn)}</td>
      <td>${formatDate(loan.dueOn)}</td>
      <td><span class="status status-${loan.status.toLowerCase()}">${escapeHtml(loan.status)}</span></td>
      <td class="row-actions">${loan.returnedOn ? '<span class="returned-note">Complete</span>' : `<button class="button button-small" type="button" data-return-loan="${loan.id}">Return</button>`}</td>
    </tr>`).join('');
}

function renderLoanChoices() {
  const bookSelect = document.querySelector('[name="bookId"]');
  const memberSelect = document.querySelector('[name="memberId"]');
  const selectedBook = bookSelect.value;
  const selectedMember = memberSelect.value;
  bookSelect.innerHTML = '<option value="">Choose a book</option>' +
    library.books.filter(book => book.availableCopies > 0).map(book =>
      `<option value="${book.id}">${escapeHtml(book.title)} (${book.availableCopies} available)</option>`
    ).join('');
  memberSelect.innerHTML = '<option value="">Choose a member</option>' +
    library.members.map(member =>
      `<option value="${member.id}">${escapeHtml(member.name)}</option>`
    ).join('');
  if (library.books.some(book => String(book.id) === selectedBook && book.availableCopies > 0)) {
    bookSelect.value = selectedBook;
  }
  if (library.members.some(member => String(member.id) === selectedMember)) {
    memberSelect.value = selectedMember;
  }
  document.querySelector('#loan-form button').disabled = !library.books.some(book => book.availableCopies > 0)
    || library.members.length === 0;
}

function render() {
  document.querySelector('#book-count').textContent = library.summary.books;
  document.querySelector('#member-count').textContent = library.summary.members;
  document.querySelector('#loan-count').textContent = library.summary.activeLoans;
  document.querySelector('#overdue-count').textContent = library.summary.overdueLoans;
  renderBooks();
  renderMembers();
  renderLoans();
  renderLoanChoices();
}

async function refresh() {
  library = await request('/api/dashboard');
  render();
}

function formValues(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function setEditingForm(form, record, titleId, submitId, cancelId, title, submitText) {
  for (const [key, value] of Object.entries(record)) {
    if (form.elements.namedItem(key)) form.elements.namedItem(key).value = value ?? '';
  }
  document.querySelector(titleId).textContent = title;
  document.querySelector(submitId).textContent = submitText;
  document.querySelector(cancelId).classList.remove('hidden');
}

function resetForm(form, titleId, submitId, cancelId, title, submitText) {
  form.reset();
  form.elements.namedItem('id').value = '';
  document.querySelector(titleId).textContent = title;
  document.querySelector(submitId).textContent = submitText;
  document.querySelector(cancelId).classList.add('hidden');
}

document.querySelector('#today').textContent = new Intl.DateTimeFormat(undefined, {
  weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
}).format(new Date());
const dueDate = new Date();
dueDate.setDate(dueDate.getDate() + 14);
document.querySelector('[name="dueOn"]').value = localDate(dueDate);
document.querySelector('[name="dueOn"]').min = localDate(new Date());

document.querySelector('#book-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = formValues(form);
  const id = values.id;
  delete values.id;
  values.totalCopies = Number(values.totalCopies);
  try {
    await request(id ? `/api/books/${id}` : '/api/books', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(values)
    });
    resetForm(form, '#book-form-title', '#book-submit', '#cancel-book-edit', 'Add a book', 'Add to collection');
    await refresh();
    showNotice(id ? 'Book details updated.' : 'Book added to the collection.');
  } catch (error) {
    showNotice(error.message, true);
  }
});

document.querySelector('#member-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = formValues(form);
  const id = values.id;
  delete values.id;
  try {
    await request(id ? `/api/members/${id}` : '/api/members', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(values)
    });
    resetForm(form, '#member-form-title', '#member-submit', '#cancel-member-edit', 'Add a member', 'Register member');
    await refresh();
    showNotice(id ? 'Member details updated.' : 'Member registered.');
  } catch (error) {
    showNotice(error.message, true);
  }
});

document.querySelector('#loan-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    await request('/api/loans', {
      method: 'POST',
      body: JSON.stringify({
        ...formValues(form),
        bookId: Number(form.elements.bookId.value),
        memberId: Number(form.elements.memberId.value)
      })
    });
    form.elements.bookId.value = '';
    form.elements.memberId.value = '';
    await refresh();
    showNotice('Book checked out successfully.');
  } catch (error) {
    showNotice(error.message, true);
  }
});

document.querySelector('#cancel-book-edit').addEventListener('click', () =>
  resetForm(document.querySelector('#book-form'), '#book-form-title', '#book-submit', '#cancel-book-edit', 'Add a book', 'Add to collection')
);
document.querySelector('#cancel-member-edit').addEventListener('click', () =>
  resetForm(document.querySelector('#member-form'), '#member-form-title', '#member-submit', '#cancel-member-edit', 'Add a member', 'Register member')
);

document.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button) return;
  try {
    if (button.dataset.editBook) {
      const book = library.books.find(item => item.id === Number(button.dataset.editBook));
      setEditingForm(document.querySelector('#book-form'), {
        id: book.id, title: book.title, author: book.author, category: book.category,
        isbn: book.isbn, totalCopies: book.totalCopies
      }, '#book-form-title', '#book-submit', '#cancel-book-edit', 'Edit book', 'Save changes');
      document.querySelector('#book-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (button.dataset.editMember) {
      const member = library.members.find(item => item.id === Number(button.dataset.editMember));
      setEditingForm(document.querySelector('#member-form'), member, '#member-form-title', '#member-submit', '#cancel-member-edit', 'Edit member', 'Save changes');
      document.querySelector('#member-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (button.dataset.returnLoan) {
      await request(`/api/loans/${button.dataset.returnLoan}/return`, { method: 'POST' });
      await refresh();
      showNotice('Book returned and available copies updated.');
    } else if (button.dataset.deleteBook) {
      const book = library.books.find(item => item.id === Number(button.dataset.deleteBook));
      if (!window.confirm(`Delete "${book.title}"? Books with loan history cannot be deleted.`)) return;
      await request(`/api/books/${button.dataset.deleteBook}`, { method: 'DELETE' });
      await refresh();
      showNotice('Book deleted.');
    } else if (button.dataset.deleteMember) {
      const member = library.members.find(item => item.id === Number(button.dataset.deleteMember));
      if (!window.confirm(`Delete ${member.name}? Members with loan history cannot be deleted.`)) return;
      await request(`/api/members/${button.dataset.deleteMember}`, { method: 'DELETE' });
      await refresh();
      showNotice('Member deleted.');
    }
  } catch (error) {
    showNotice(error.message, true);
  }
});

refresh().catch(error => showNotice(error.message, true));
