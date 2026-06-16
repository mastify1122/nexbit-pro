const express = require('express');
const path = require('path');
const fs = require('fs');
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const DB_PATH = path.join(__dirname, 'database.json');

// Memory buffer store to cache OTP tokens temporarily
let otpOverseerCache = {};

if (!fs.existsSync(DB_PATH)) {
    const initialData = {
        users: [
            { id: 11223344, email: "admin@nexbit.com", phone: "+923001234567", walletBalance: 500.00, tradeControlMode: 'normal', kycStatus: 'Approved', canTrade: true, canWithdraw: true },
            { id: 55667788, email: "user@nexbit.com", phone: "+923117654321", walletBalance: 1250.50, tradeControlMode: 'Win', kycStatus: 'Pending', canTrade: true, canWithdraw: true }
        ],
        trades: [],
        pendingDeposits: [],
        withdrawalRequests: [],
        pendingKycs: []
    };
    fs.writeFileSync(DB_PATH, JSON.stringify(initialData, null, 4));
}

function readDB() { return JSON.parse(fs.readFileSync(DB_PATH, 'utf8')); }
function writeDB(data) { fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 4)); }

// ================= FRONTEND ROUTING =================
app.get('/', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'index.html')); });
app.get('/dashboard', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'dashboard.html')); });
app.get('/admin-panel', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'admin.html')); });

// ================= OTP GENERATOR & DISPATCH AGENT =================
app.post('/api/auth/request-otp', (req, res) => {
    const { identifier } = req.body;
    if(!identifier) return res.status(400).json({ message: "Node target identifier missing." });

    // Generate random 6-digit security secure token OTP
    const generatedOtp = Math.floor(100000 + Math.random() * 900000).toString();
    
    // Save in server runtime memory buffer
    otpOverseerCache[identifier] = generatedOtp;

    console.log(`[OUTBOUND SMS/EMAIL BROADCAST CLOUD] Sent to: ${identifier} | OTP: ${generatedOtp}`);
    res.json({ success: true, otp: generatedOtp });
});

// ================= VERIFY OTP & SIGNUP/LOGIN NODE =================
app.post('/api/auth/verify-otp', (req, res) => {
    const { identifier, authType, otp } = req.body;

    if (!identifier || !otp) return res.status(400).json({ success: false, message: "Missing data payload." });

    // Check memory store for matching otp token code
    if (otpOverseerCache[identifier] !== otp) {
        return res.status(401).json({ success: false, message: "Security Warning: Incorrect 6-Digit OTP token entered!" });
    }

    // Clear verification cache once verified successful
    delete otpOverseerCache[identifier];

    let db = readDB();
    let user = db.users.find(u => u.email === identifier || u.phone === identifier);

    if (!user) {
        // Automatically create account if completely fresh new system user
        const newUID = Math.floor(10000000 + Math.random() * 90000000);
        user = {
            id: newUID,
            email: authType === 'email' || authType === 'google' || authType === 'apple' ? identifier : null,
            phone: authType === 'phone' ? identifier : null,
            walletBalance: 0.00,
            tradeControlMode: 'normal',
            kycStatus: 'Unverified',
            canTrade: true,
            canWithdraw: true
        };
        db.users.push(user);
        writeDB(db);
        return res.json({ success: true, message: "Account created via secure gate!", userId: user.id });
    }

    res.json({ success: true, message: "Welcome back system node verified!", userId: user.id });
});

// ================= ADMIN LIVE FEED =================
app.get('/admin/central-data-logs', (req, res) => { res.json(readDB()); });

app.post('/admin/change-mode', (req, res) => {
    const { userId, mode } = req.body;
    let db = readDB();
    const user = db.users.find(u => u.id === parseInt(userId));
    if (user) { user.tradeControlMode = mode; writeDB(db); return res.json({ success: true }); }
    res.status(404).json({ message: "User missing." });
});

app.post('/admin/update-balance', (req, res) => {
    const { userId, amount } = req.body;
    let db = readDB();
    const user = db.users.find(u => u.id === parseInt(userId));
    if (user) { user.walletBalance = parseFloat(amount); writeDB(db); return res.json({ success: true, message: "Balance updated!" }); }
    res.status(404).json({ message: "User missing." });
});

app.post('/admin/toggle-permission', (req, res) => {
    const { userId, type, allow } = req.body;
    let db = readDB();
    const user = db.users.find(u => u.id === parseInt(userId));
    if (user) {
        if (type === 'trade') user.canTrade = allow;
        if (type === 'withdraw') user.canWithdraw = allow;
        writeDB(db); return res.json({ success: true });
    }
    res.status(404).json({ message: "User not found." });
});

// ================= DEPOSIT ACTIONS =================
app.post('/api/deposit/submit', (req, res) => {
    const { userId, amount, hash } = req.body;
    const uId = parseInt(userId);
    let db = readDB();
    let user = db.users.find(u => u.id === uId);
    if (!user) return res.status(404).json({ message: "User invalid." });

    db.pendingDeposits.push({ id: Date.now(), userId: uId, amount: parseFloat(amount), hash: hash });
    writeDB(db); res.json({ message: "Receipt submitted successfully!" });
});

app.post('/admin/action-deposit', (req, res) => {
    const { depositId, action } = req.body;
    let db = readDB();
    const index = db.pendingDeposits.findIndex(d => d.id === parseInt(depositId));
    if (index === -1) return res.status(404).json({ message: "Deposit not found." });
    
    const deposit = db.pendingDeposits[index];
    if (action === 'approve') {
        const user = db.users.find(u => u.id === deposit.userId);
        if (user) user.walletBalance += deposit.amount;
    }
    db.pendingDeposits.splice(index, 1);
    writeDB(db); res.json({ message: `Deposit processed!` });
});

// ================= WITHDRAWAL ACTIONS =================
app.post('/api/withdraw/submit', (req, res) => {
    const { userId, address, amount } = req.body;
    const uId = parseInt(userId);
    const amt = parseFloat(amount);

    let db = readDB();
    const user = db.users.find(u => u.id === uId);
    if (!user) return res.status(404).json({ message: "Invalid user!" });
    if (!user.canWithdraw) return res.status(403).json({ message: "Withdrawal restricted!" });
    if (user.walletBalance < amt) return res.status(400).json({ message: "Insufficient balance!" });

    user.walletBalance -= amt;
    db.withdrawalRequests.push({ id: Date.now(), userId: uId, address, amount: amt });
    writeDB(db); res.json({ message: "Withdraw request lodged!" });
});

app.post('/admin/action-withdraw', (req, res) => {
    const { withdrawId, action } = req.body;
    let db = readDB();
    const index = db.withdrawalRequests.findIndex(w => w.id === parseInt(withdrawId));
    if (index === -1) return res.status(404).json({ message: "Request missing." });
    
    const request = db.withdrawalRequests[index];
    if (action === 'reject') {
        const user = db.users.find(u => u.id === request.userId);
        if (user) user.walletBalance += request.amount;
    }
    db.withdrawalRequests.splice(index, 1);
    writeDB(db); res.json({ message: `Withdrawal processed!` });
});

// ================= KYC MANAGEMENT =================
app.post('/api/kyc/submit', (req, res) => {
    const { userId, name, type, docNum } = req.body;
    const uId = parseInt(userId);
    let db = readDB();
    let user = db.users.find(u => u.id === uId);
    if (!user) return res.status(404).json({ message: "UID error." });
    
    user.kycStatus = 'Pending';
    db.pendingKycs = db.pendingKycs.filter(k => k.userId !== uId);
    db.pendingKycs.push({ id: Date.now(), userId: uId, name, type, docNum });
    writeDB(db); res.json({ message: "Identity proof uploaded!" });
});

app.post('/admin/action-kyc', (req, res) => {
    const { kycId, action } = req.body;
    let db = readDB();
    const index = db.pendingKycs.findIndex(k => k.id === parseInt(kycId));
    if (index === -1) return res.status(404).json({ message: "KYC missing." });

    const kycClaim = db.pendingKycs[index];
    const user = db.users.find(u => u.id === kycClaim.userId);
    if (user) user.kycStatus = action === 'approve' ? 'Approved' : 'Rejected';
    db.pendingKycs.splice(index, 1);
    writeDB(db); res.json({ message: `KYC processed!` });
});

// ================= TRADING ENGINE =================
app.post('/api/trade/submit', (req, res) => {
    const { userId, asset, direction, amount, leverage } = req.body;
    const uId = parseInt(userId);
    let db = readDB();
    let user = db.users.find(u => u.id === uId);
    if (!user) return res.status(404).json({ message: "User session error." });
    if (!user.canTrade) return res.json({ success: false, message: "Order Rejected! Trading blocked." });

    let fakeEntryPrice = asset.includes("BTC") ? 67450.25 : asset.includes("ETH") ? 3480.15 : asset.includes("SOL") ? 145.80 : 2350.00;
    db.trades.push({ id: Date.now(), userId: uId, asset, direction, amount: parseFloat(amount), leverage: parseInt(leverage), entryPrice: fakeEntryPrice });
    writeDB(db); res.json({ success: true, message: `Order executed at market price $${fakeEntryPrice}` });
});

app.listen(PORT, () => { console.log(`Server Terminal Core System Active At: http://localhost:${PORT}`); });