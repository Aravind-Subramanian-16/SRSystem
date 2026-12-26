const path = require('path');
const crypto = require('crypto');

require('dotenv').config({ path: path.join(__dirname, 'student-registry', '.env') });
require('dotenv').config();

// Bind to port 3000 (0.0.0.0) as required by the preview environment.
const PORT = Number(process.env.DEFAULT_APP_PORT || 3000);

// If MongoDB is configured, delegate directly to the original unmodified backend.
if (process.env.MONGODB_URI) {
  process.env.PORT = String(PORT);
  if (!process.env.SESSION_SECRET) {
    process.env.SESSION_SECRET = crypto.randomBytes(32).toString('hex');
    console.warn('[Preview] SESSION_SECRET not set; using an ephemeral dev secret.');
  }
  require('./student-registry/server.js');
} else {
  startInMemoryPreview();
}

function startInMemoryPreview() {
  const express = require('express');
  const session = require('express-session');
  const bcrypt = require('bcryptjs');
  const v = require('./student-registry/views');

  console.warn('[Preview] MONGODB_URI is not set — running in-memory preview mode. Original student-registry/server.js and student-registry/db.js are unchanged.');

  const users = [];
  const students = [];
  const newId = () => crypto.randomBytes(12).toString('hex');
  const isValidId = id => /^[a-f0-9]{24}$/i.test(String(id || ''));

  function seed() {
    users.push({
      _id: newId(),
      email: 'admin@campus.test',
      password_hash: bcrypt.hashSync('Admin@123', 10),
      role: 'admin'
    });

    const initialStudents = [
      {
        student_id: 'STU001',
        name: 'Asha Kumar',
        email: 'asha@campus.test',
        phone: '9876543210',
        dob: '2004-05-14',
        department: 'Computer Science',
        year: 3,
        address: '12 MG Road, Bengaluru',
        password: 'Student@123'
      },
      {
        student_id: 'STU002',
        name: 'Rahul Nair',
        email: 'rahul@campus.test',
        phone: '9123456780',
        dob: '2005-09-02',
        department: 'Electronics',
        year: 2,
        address: '45 Park Street, Kochi',
        password: 'Student@123'
      }
    ];

    for (const s of initialStudents) {
      const user = {
        _id: newId(),
        email: s.email.toLowerCase(),
        password_hash: bcrypt.hashSync(s.password, 10),
        role: 'student'
      };
      users.push(user);
      students.push({
        _id: newId(),
        user_id: user._id,
        student_id: s.student_id.toUpperCase(),
        name: s.name,
        phone: s.phone,
        dob: s.dob,
        department: s.department,
        year: s.year,
        address: s.address
      });
    }
  }

  seed();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.urlencoded({ extended: false }));
  app.use(express.static(path.join(__dirname, 'student-registry', 'public')));

  app.use(session({
    secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: false
    }
  }));

  app.use((req, res, next) => {
    const found = req.session.userId
      ? users.find(u => u._id === req.session.userId)
      : null;

    req.user = found
      ? { _id: found._id, id: found._id, email: found.email, role: found.role }
      : null;

    req.notice = req.session.notice;
    delete req.session.notice;
    next();
  });

  const send = (req, res, title, body, notice = req.notice, status = 200) =>
    res.status(status).send(v.page(title, body, { user: req.user, notice }));

  const fail = (req, res, status, text) =>
    send(
      req,
      res,
      status === 401 ? 'Log in' : `Error ${status}`,
      status === 401 ? v.chooser() : '<a href="/">Go to home page</a>',
      { type: 'error', text },
      status
    );

  const requireLogin = (req, res, next) =>
    req.user ? next() : fail(req, res, 401, 'Please log in to continue.');

  const requireAdmin = [
    requireLogin,
    (req, res, next) =>
      req.user.role === 'admin'
        ? next()
        : fail(req, res, 403, 'You are not allowed to access this page.')
  ];

  const ROLES = { admin: 'Admin', student: 'Student' };

  function byId(id) {
    if (!isValidId(id)) return null;
    const s = students.find(row => row._id === id);
    if (!s) return null;
    const u = users.find(row => row._id === s.user_id);
    if (!u) return null;
    return {
      ...s,
      id: s._id,
      user_id: u._id,
      email: u.email
    };
  }

  function read(body) {
    return Object.fromEntries(
      v.FIELDS.map(([k]) => [k, String(body[k] || '').trim()])
    );
  }

  function validate(s, userId = null, studentDocId = null) {
    const missing = v.FIELDS
      .filter(([k]) => !s[k])
      .map(([, label]) => label);

    if (missing.length) return `Required: ${missing.join(', ')}.`;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email))
      return 'Enter a valid email address.';

    if (!/^\d{10}$/.test(s.phone))
      return 'Phone number must be exactly 10 digits.';

    const d = new Date(s.dob);
    if (
      Number.isNaN(d.getTime()) ||
      d.toISOString().slice(0, 10) !== s.dob ||
      d > new Date()
    ) return 'Enter a valid date of birth.';

    if (!['1', '2', '3', '4'].includes(s.year))
      return 'Select a year from 1 to 4.';

    const normalizedStudentId = s.student_id.toUpperCase();
    if (students.some(st => st.student_id === normalizedStudentId && st._id !== studentDocId))
      return 'Student ID already exists.';

    const normalizedEmail = s.email.toLowerCase();
    if (users.some(u => u.email === normalizedEmail && u._id !== userId))
      return 'Email already exists.';

    return null;
  }

  function addStudent(s, password) {
    const user = {
      _id: newId(),
      email: s.email.toLowerCase(),
      password_hash: bcrypt.hashSync(password, 10),
      role: 'student'
    };
    users.push(user);

    const student = {
      _id: newId(),
      user_id: user._id,
      student_id: s.student_id.toUpperCase(),
      name: s.name,
      phone: s.phone,
      dob: s.dob,
      department: s.department,
      year: Number(s.year),
      address: s.address
    };
    students.push(student);
    return student;
  }

  function signIn(req, res, userId, next) {
    req.session.regenerate(err => {
      if (err) return next(err);
      req.session.userId = String(userId);
      res.redirect('/');
    });
  }

  const signupForm = s =>
    v.studentForm(s, '/register/student', true, 'Create student account', '/login/student');

  app.get('/', (req, res) => {
    res.redirect(
      !req.user
        ? '/login'
        : req.user.role === 'admin'
          ? '/admin'
          : '/profile'
    );
  });

  app.get('/login', (req, res) =>
    req.user
      ? res.redirect('/')
      : send(req, res, 'Log in', v.chooser())
  );

  app.get('/login/:role(admin|student)', (req, res) =>
    req.user
      ? res.redirect('/')
      : send(
          req,
          res,
          `${ROLES[req.params.role]} login`,
          v.login(req.params.role)
        )
  );

  app.post('/login/:role(admin|student)', (req, res, next) => {
    const { role } = req.params;
    const email = String(req.body.email || '').trim().toLowerCase();
    const user = users.find(u => u.email === email && u.role === role);

    if (
      !user ||
      !bcrypt.compareSync(String(req.body.password || ''), user.password_hash)
    ) {
      return send(
        req,
        res,
        `${ROLES[role]} login`,
        v.login(role, email),
        { type: 'error', text: 'Email or password is incorrect.' },
        401
      );
    }

    signIn(req, res, user._id, next);
  });

  app.get('/register/student', (req, res) =>
    req.user
      ? res.redirect('/')
      : send(req, res, 'Create student account', signupForm({}))
  );

  app.post('/register/student', (req, res, next) => {
    if (req.user)
      return fail(req, res, 403, 'Log out before creating a new account.');

    const s = read(req.body);
    const password = String(req.body.password || '');
    const error = validate(s) ||
      (password.length < 8 && 'Password must be at least 8 characters.');

    if (error) {
      return send(
        req,
        res,
        'Create student account',
        signupForm(s),
        { type: 'error', text: error },
        422
      );
    }

    const student = addStudent(s, password);
    signIn(req, res, student.user_id, next);
  });

  app.get('/register/admin', (req, res) =>
    req.user
      ? res.redirect('/')
      : send(req, res, 'Create admin account', v.adminSignup())
  );

  app.post('/register/admin', (req, res, next) => {
    if (req.user)
      return fail(req, res, 403, 'Log out before creating a new account.');

    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const adminCode = process.env.ADMIN_CODE || 'CAMPUS-ADMIN-2026';

    const reject = (text, status = 422) =>
      send(
        req,
        res,
        'Create admin account',
        v.adminSignup(email),
        { type: 'error', text },
        status
      );

    if (req.body.code !== adminCode)
      return reject('Admin code is incorrect.', 403);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return reject('Enter a valid email address.');

    if (password.length < 8)
      return reject('Password must be at least 8 characters.');

    if (users.some(u => u.email === email))
      return reject('Email already exists.');

    const user = {
      _id: newId(),
      email,
      password_hash: bcrypt.hashSync(password, 10),
      role: 'admin'
    };
    users.push(user);
    signIn(req, res, user._id, next);
  });

  app.post('/logout', requireLogin, (req, res) =>
    req.session.destroy(() => res.redirect('/login'))
  );

  app.get('/profile', requireLogin, (req, res) => {
    const own = students.find(s => s.user_id === req.user._id);
    own
      ? res.redirect(`/students/${own._id}`)
      : res.redirect('/admin');
  });

  app.get('/students/:id', requireLogin, (req, res) => {
    const s = byId(req.params.id);
    const isAdmin = req.user.role === 'admin';

    if (!s)
      return fail(req, res, 404, 'Student not found.');

    if (!isAdmin && s.user_id !== req.user.id)
      return fail(req, res, 403, 'You are not allowed to view this record.');

    send(req, res, 'Student profile', v.profile(s, isAdmin));
  });

  app.get('/admin', requireAdmin, (req, res) => {
    const q = String(req.query.q || '').trim();
    const sorted = [...students].sort((a, b) => a.student_id.localeCompare(b.student_id));

    const rows = sorted
      .map(s => {
        const u = users.find(row => row._id === s.user_id);
        return {
          id: s._id,
          user_id: s.user_id,
          student_id: s.student_id,
          name: s.name,
          email: u ? u.email : '',
          phone: s.phone,
          department: s.department,
          year: s.year
        };
      })
      .filter(s =>
        !q ||
        [s.student_id, s.name, s.email, s.department].some(value =>
          String(value).toLowerCase().includes(q.toLowerCase())
        )
      );

    const departments = new Set(students.map(s => s.department));
    const admins = users.filter(u => u.role === 'admin').length;

    send(
      req,
      res,
      'Admin dashboard',
      v.dashboard(rows, q, {
        total: students.length,
        departments: departments.size,
        admins
      })
    );
  });

  const showForm = (req, res, s, action, isNew, error) =>
    send(
      req,
      res,
      isNew ? 'Add student' : 'Edit student',
      v.studentForm(s, action, isNew),
      error ? { type: 'error', text: error } : undefined,
      error ? 422 : 200
    );

  const done = (req, res, text) => {
    req.session.notice = { type: 'success', text };
    res.redirect('/admin');
  };

  app.get('/admin/students/new', requireAdmin, (req, res) =>
    showForm(req, res, {}, '/admin/students', true)
  );

  app.post('/admin/students', requireAdmin, (req, res) => {
    const s = read(req.body);
    const password = String(req.body.password || '');
    const error = validate(s) ||
      (password.length < 8 && 'Password must be at least 8 characters.');

    if (error)
      return showForm(req, res, s, '/admin/students', true, error);

    addStudent(s, password);
    done(req, res, 'Student added successfully.');
  });

  app.get('/admin/students/:id/edit', requireAdmin, (req, res) => {
    const s = byId(req.params.id);
    s
      ? showForm(req, res, s, `/admin/students/${s.id}`, false)
      : fail(req, res, 404, 'Student not found.');
  });

  app.post('/admin/students/:id', requireAdmin, (req, res) => {
    const old = byId(req.params.id);
    if (!old)
      return fail(req, res, 404, 'Student not found.');

    const s = read(req.body);
    const error = validate(s, old.user_id, old.id);

    if (error)
      return showForm(req, res, s, `/admin/students/${old.id}`, false, error);

    const user = users.find(u => u._id === old.user_id);
    if (user) user.email = s.email.toLowerCase();

    const student = students.find(st => st._id === old.id);
    if (student) {
      student.student_id = s.student_id.toUpperCase();
      student.name = s.name;
      student.phone = s.phone;
      student.dob = s.dob;
      student.department = s.department;
      student.year = Number(s.year);
      student.address = s.address;
    }

    done(req, res, 'Student updated successfully.');
  });

  app.use((req, res) => fail(req, res, 404, 'Page not found.'));

  app.use((err, req, res, next) => {
    console.error('Application error:', err.message);
    if (res.headersSent) return next(err);
    res.status(500).send('Something went wrong. Please try again.');
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Running on port ${PORT} (in-memory preview)`);
  });
}
