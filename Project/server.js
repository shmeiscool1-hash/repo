// server.js
// Run: npm install express stripe cors && node server.js

const express = require('express');
const Stripe = require('stripe');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const stripe = Stripe(process.env.STRIPE_SECRET_KEY || '');

const DB_FILE = path.join(__dirname, 'leaderboard.json');
const MIN_AMOUNT = 1;

// ── Moderation ────────────────────────────────────────────────────────────────

const BLOCKED = ['helloworld'];

function isBlocked(message) {
  const lower = message.toLowerCase();
  return BLOCKED.some(word => lower.includes(word));
}

// ─────────────────────────────────────────────────────────────────────────────

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── Helpers ──────────────────────────────────────────────────────────────────

function readEntries() {
  try {
    if (!fs.existsSync(DB_FILE)) return [];
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch { return []; }
}

function writeEntries(entries) {
  fs.writeFileSync(DB_FILE, JSON.stringify(entries, null, 2));
}

// ── Routes ───────────────────────────────────────────────────────────────────

// 1. Create a Stripe PaymentIntent
app.post('/create-payment-intent', async (req, res) => {
  const { message, amount } = req.body;

  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'Message is required.' });
  }

  if (isBlocked(message)) {
    return res.status(400).json({ error: 'Message not allowed.' });
  }

  const dollars = parseInt(amount);
  if (!dollars || dollars < MIN_AMOUNT) {
    return res.status(400).json({ error: `Minimum amount is $${MIN_AMOUNT}.` });
  }

  try {
    const paymentIntent = await stripe.paymentIntents.create({
      amount: dollars * 100,
      currency: 'usd',
      metadata: {
        message: message.trim().slice(0, 120),
        dollars: String(dollars),
      },
    });

    res.json({ clientSecret: paymentIntent.client_secret });
  } catch (err) {
    console.error('Stripe error:', err.message);
    res.status(500).json({ error: 'Payment setup failed.' });
  }
});

// 2. Confirm payment and update leaderboard
//    Frontend calls this after Stripe confirms the payment, passing the paymentIntentId.
//    We verify with Stripe that it actually succeeded before writing to the leaderboard.
app.post('/confirm-payment', async (req, res) => {
  const { paymentIntentId } = req.body;

  if (!paymentIntentId) {
    return res.status(400).json({ error: 'Missing paymentIntentId.' });
  }

  try {
    // Verify with Stripe that this payment actually succeeded
    const pi = await stripe.paymentIntents.retrieve(paymentIntentId);

    if (pi.status !== 'succeeded') {
      return res.status(400).json({ error: 'Payment has not succeeded.' });
    }

    const message = pi.metadata.message;
    const dollars = parseInt(pi.metadata.dollars);

    if (!message || !dollars) {
      return res.status(400).json({ error: 'Missing metadata.' });
    }

    if (isBlocked(message)) {
      return res.status(400).json({ error: 'Message not allowed.' });
    }

    const entries = readEntries();
    const normalised = message.toLowerCase();
    const existing = entries.find(e => e.message.toLowerCase() === normalised);

    if (existing) {
      existing.amount += dollars;
    } else {
      entries.push({ message, amount: dollars });
    }

    entries.sort((a, b) => b.amount - a.amount);
    writeEntries(entries);
    console.log(`✓ Leaderboard updated: "${message}" +$${dollars}`);

    res.json({ success: true, entries });
  } catch (err) {
    console.error('Confirm error:', err.message);
    res.status(500).json({ error: 'Could not verify payment.' });
  }
});

// 3. Get leaderboard
app.get('/leaderboard', (req, res) => {
  res.json(readEntries());
});

// 4. Admin bypass
app.post('/admin/post-message', (req, res) => {
  const adminKey = process.env.ADMIN_KEY || 'myadminkey';
  const { key, message, amount } = req.body;

  if (key !== adminKey) {
    return res.status(401).json({ error: 'Unauthorized.' });
  }

  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'Message is required.' });
  }

  if (isBlocked(message)) {
    return res.status(400).json({ error: 'Message not allowed.' });
  }

  const dollars = parseInt(amount) || 0;
  const entries = readEntries();
  const normalised = message.trim().toLowerCase();
  const existing = entries.find(e => e.message.toLowerCase() === normalised);

  if (existing) {
    existing.amount += dollars;
  } else {
    entries.push({ message: message.trim(), amount: dollars });
  }

  entries.sort((a, b) => b.amount - a.amount);
  writeEntries(entries);
  console.log(`[ADMIN] Posted: "${message}" $${dollars}`);
  res.json({ success: true, entries });
});

// ── Start ─────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`
  ✅ Server running at http://localhost:${PORT}

  Setup checklist:
  1. Add your Stripe key:
     export STRIPE_SECRET_KEY=sk_test_...

  2. Open http://localhost:${PORT} in your browser
  `);
});
