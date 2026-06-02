const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const DB_FILE = path.join(__dirname, 'db.json');

// ------- Работа с "базой" (db.json) -------

function getInitialData() {
  return {
    users: [],
    assignments: [],
    submissions: [],
    chat: [],
    connectionEvents: []
  };
}

function readDB() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      const initialData = getInitialData();
      fs.writeFileSync(DB_FILE, JSON.stringify(initialData, null, 2), 'utf-8');
      return initialData;
    }
    const content = fs.readFileSync(DB_FILE, 'utf-8');
    if (!content.trim()) {
      const initialData = getInitialData();
      fs.writeFileSync(DB_FILE, JSON.stringify(initialData, null, 2), 'utf-8');
      return initialData;
    }
    return JSON.parse(content);
  } catch (e) {
    console.error('Ошибка чтения db.json:', e);
    return getInitialData();
  }
}

function writeDB(data) {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    console.error('Ошибка записи db.json:', e);
  }
}

// ------- Настройки Express -------

// Раздаём статику (index.html, скрипты и т.д.)
app.use(express.static('.'));

// Увеличенный лимит тела JSON и urlencoded, чтобы картинка в base64 (включая gif) влезала
// 15mb можно поменять на 10mb/20mb по желанию. [web:236][web:237]
app.use(express.json({ limit: '15mb', type: ['application/json', 'text/plain'] }));
app.use(express.urlencoded({ limit: '15mb', extended: true }));

// ------- API: общие данные -------

app.get('/api/data', (req, res) => {
  const db = readDB();
  res.json(db);
});

// общий POST (для старого кода)
app.post('/api/data', (req, res) => {
  const db = readDB();
  const { assignments, submissions } = req.body || {};

  if (Array.isArray(assignments)) {
    db.assignments = assignments;
  }
  if (Array.isArray(submissions)) {
    db.submissions = submissions;
  }

  writeDB(db);
  res.json({ status: 'ok' });
});

// ------- API: регистрация и вход -------

app.post('/api/register', (req, res) => {
  try {
    const { role, username, password } = req.body || {};
    if (!role || !username || !password) {
      return res.status(400).json({ error: 'BAD_REQUEST', message: 'role, username, password required' });
    }

    const db = readDB();
    const passExists = db.users.some(u => u.password === password);
    if (passExists) {
      return res.status(400).json({ error: 'PASSWORD_EXISTS', message: 'Password already exists' });
    }

    db.users.push({ role, username, password });
    writeDB(db);

    return res.json({ ok: true });
  } catch (e) {
    console.error('Ошибка в /api/register:', e);
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Server error' });
  }
});

app.post('/api/login', (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: 'BAD_REQUEST', message: 'username, password required' });
    }

    const db = readDB();
    const user = db.users.find(u => u.username === username && u.password === password);
    if (!user) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid username or password' });
    }

    return res.json({ username: user.username, role: user.role });
  } catch (e) {
    console.error('Ошибка в /api/login:', e);
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Server error' });
  }
});

// ------- API: задания и попытки -------

app.post('/api/save-assignment', (req, res) => {
  try {
    const assignment = req.body;
    if (!assignment || !assignment.id) {
      return res.status(400).json({ error: 'BAD_REQUEST', message: 'assignment.id required' });
    }

    const db = readDB();
    const idx = db.assignments.findIndex(a => String(a.id) === String(assignment.id));
    if (idx === -1) {
      db.assignments.push(assignment);
    } else {
      db.assignments[idx] = assignment;
    }
    writeDB(db);

    return res.json({ ok: true });
  } catch (e) {
    console.error('Ошибка в /api/save-assignment:', e);
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Server error' });
  }
});

app.post('/api/save-submission', (req, res) => {
  try {
    const submission = req.body;
    if (!submission || !submission.assignmentId || !submission.student) {
      return res.status(400).json({ error: 'BAD_REQUEST', message: 'submission.assignmentId and student required' });
    }

    const db = readDB();
    db.submissions.push(submission);

    const ass = db.assignments.find(a => String(a.id) === String(submission.assignmentId));
    if (ass) {
      ass.students = ass.students || [];
      if (!ass.students.includes(submission.student)) {
        ass.students.push(submission.student);
      }
    }

    writeDB(db);

    return res.json({ ok: true });
  } catch (e) {
    console.error('Ошибка в /api/save-submission:', e);
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Server error' });
  }
});

// ------- API: лог соединения -------

app.post('/api/connection-log', (req, res) => {
  try {
    const { username, event, timestamp } = req.body || {};
    if (!username || !event || !timestamp) {
      return res.status(400).json({ error: 'BAD_REQUEST', message: 'username, event, timestamp required' });
    }

    const db = readDB();
    db.connectionEvents = db.connectionEvents || [];
    db.connectionEvents.push({ username, event, timestamp });
    writeDB(db);

    return res.json({ ok: true });
  } catch (e) {
    console.error('Ошибка в /api/connection-log:', e);
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Server error' });
  }
});

// ------- Чат и синхронизация через socket.io -------

io.on('connection', (socket) => {
  console.log('Новый клиент подключился');

  socket.on('send-chat', (msg) => {
    const db = readDB();
    db.chat.push(msg);
    writeDB(db);
    io.emit('receive-chat', msg);
  });

  socket.on('sync-data', (data) => {
    const db = readDB();
    if (Array.isArray(data.assignments)) {
      const existingIds = new Set(db.assignments.map(a => a.id));
      const newAssignments = data.assignments.filter(a => !existingIds.has(a.id));
      db.assignments = db.assignments.concat(newAssignments);
      writeDB(db);
    }
    socket.emit('sync-ack', { assignments: db.assignments });
  });

  socket.on('disconnect', () => {
    console.log('Клиент отключился');
  });
});

// ------- Запуск сервера -------

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Сервер запущен: http://localhost:${PORT}`);
});