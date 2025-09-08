const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mysql = require('mysql2/promise');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// মিডলওয়্যার
app.use(cors());
app.use(express.json());

// ডেটাবেস কনফিগারেশন
const dbConfig = {
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'adreward_db',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
};

// ডেটাবেস কানেকশন পুল তৈরি করুন
const pool = mysql.createPool(dbConfig);

// টেলিগ্রাম ডেটা ভেরিফিকেশন
function verifyTelegramData(authData) {
    // এখানে টেলিগ্রাম অথেন্টিকেশন ডেটা ভেরিফাই করার লজিক যোগ করুন
    // ডেমোর জন্য আমরা শুধু ডেটা পার্স করছি
    try {
        const params = new URLSearchParams(authData);
        const userData = {};
        
        for (const [key, value] of params) {
            if (key === 'user') {
                userData.user = JSON.parse(value);
            } else {
                userData[key] = value;
            }
        }
        
        return userData;
    } catch (error) {
        return null;
    }
}

// JWT টোকেন ভেরিফিকেশন
function authenticateToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    
    if (!token) {
        return res.sendStatus(401);
    }
    
    try {
        const userData = verifyTelegramData(token);
        if (!userData || !userData.user || !userData.user.id) {
            return res.sendStatus(403);
        }
        
        req.user = userData.user;
        next();
    } catch (error) {
        return res.sendStatus(403);
    }
}

// এডমিন অথেন্টিকেশন
function authenticateAdmin(req, res, next) {
    // ডেটাবেস থেকে এডমিন স্ট্যাটাস চেক করুন
    pool.execute('SELECT is_admin FROM users WHERE telegram_id = ?', [req.user.id])
        .then(([rows]) => {
            if (rows.length > 0 && rows[0].is_admin) {
                req.user.is_admin = true;
                next();
            } else {
                res.status(403).json({ error: 'Admin access required' });
            }
        })
        .catch(error => {
            console.error('Database error:', error);
            res.status(500).json({ error: 'Internal server error' });
        });
}

// রাউটস

// সিস্টেম সেটিংস পান
app.get('/api/system-settings', async (req, res) => {
    try {
        const [settings] = await pool.execute(
            'SELECT setting_key, setting_value FROM system_settings'
        );
        
        const result = {
            min_withdraw_amount: 5.00 // ডিফল্ট মান
        };
        
        settings.forEach(setting => {
            if (setting.setting_key === 'min_withdraw_amount') {
                result.min_withdraw_amount = parseFloat(setting.setting_value);
            }
        });
        
        res.json(result);
    } catch (error) {
        console.error('Error fetching system settings:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ব্যবহারকারী ডেটা পাওয়া বা তৈরি করা
app.post('/api/user', authenticateToken, async (req, res) => {
    try {
        const telegramId = req.user.id;
        const username = req.user.username || '';
        const firstName = req.user.first_name || '';
        const lastName = req.user.last_name || '';
        
        // ব্যবহারকারী আছে কিনা চেক করুন
        const [users] = await pool.execute(
            'SELECT * FROM users WHERE telegram_id = ?',
            [telegramId]
        );
        
        let user;
        if (users.length === 0) {
            // নতুন ব্যবহারকারী তৈরি করুন
            const [result] = await pool.execute(
                'INSERT INTO users (telegram_id, username, first_name, last_name, balance, ads_watched, total_earned, referred_count, theme) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [telegramId, username, firstName, lastName, 0, 0, 0, 0, 'light']
            );
            
            user = {
                id: result.insertId,
                telegram_id: telegramId,
                username,
                first_name: firstName,
                last_name: lastName,
                balance: 0,
                ads_watched: 0,
                total_earned: 0,
                referred_count: 0,
                theme: 'light',
                is_admin: false
            };
        } else {
            user = users[0];
            user.is_admin = user.is_admin === 1;
        }
        
        res.json(user);
    } catch (error) {
        console.error('Database error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// বিজ্ঞাপন দেখার রিকোয়েস্ট
app.post('/api/watch-ad', authenticateToken, async (req, res) => {
    try {
        const { ad_id } = req.body;
        const telegramId = req.user.id;
        const reward = 0.0005;
        
        // ট্রানজ্যাকশন শুরু করুন
        const connection = await pool.getConnection();
        await connection.beginTransaction();
        
        try {
            // ব্যবহারকারীর ব্যালেন্স আপডেট করুন
            const [result] = await connection.execute(
                'UPDATE users SET balance = balance + ?, ads_watched = ads_watched + 1, total_earned = total_earned + ? WHERE telegram_id = ?',
                [reward, reward, telegramId]
            );
            
            if (result.affectedRows === 0) {
                throw new Error('User not found');
            }
            
            // রিওয়ার্ড হিস্টরিতে যোগ করুন
            await connection.execute(
                'INSERT INTO reward_history (user_id, ad_id, amount) VALUES ((SELECT id FROM users WHERE telegram_id = ?), ?, ?)',
                [telegramId, ad_id, reward]
            );
            
            // ট্রানজ্যাকশন কমিট করুন
            await connection.commit();
            
            // আপডেট করা ব্যবহারকারীর ডেটা ফেরত দিন
            const [users] = await connection.execute(
                'SELECT * FROM users WHERE telegram_id = ?',
                [telegramId]
            );
            
            connection.release();
            
            res.json({
                success: true,
                reward: reward,
                balance: users[0].balance,
                ads_watched: users[0].ads_watched,
                total_earned: users[0].total_earned
            });
        } catch (error) {
            // ট্রানজ্যাকশন রোলব্যাক করুন
            await connection.rollback();
            connection.release();
            throw error;
        }
    } catch (error) {
        console.error('Error watching ad:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// উত্তোলন রিকোয়েস্ট
app.post('/api/withdraw', authenticateToken, async (req, res) => {
    try {
        const { amount, method, account } = req.body;
        const telegramId = req.user.id;
        
        // ন্যূনতম উত্তোলন পরিমাণ চেক করুন
        const [settings] = await pool.execute(
            'SELECT setting_value FROM system_settings WHERE setting_key = "min_withdraw_amount"'
        );
        
        const minWithdrawAmount = settings.length > 0 ? parseFloat(settings[0].setting_value) : 5.00;
        
        if (amount < minWithdrawAmount) {
            return res.status(400).json({ error: `Minimum withdrawal amount is ${minWithdrawAmount} USDT` });
        }
        
        // ট্রানজ্যাকশন শুরু করুন
        const connection = await pool.getConnection();
        await connection.beginTransaction();
        
        try {
            // ব্যবহারকারীর ব্যালেন্স চেক করুন
            const [users] = await connection.execute(
                'SELECT balance FROM users WHERE telegram_id = ?',
                [telegramId]
            );
            
            if (users.length === 0) {
                throw new Error('User not found');
            }
            
            if (users[0].balance < amount) {
                throw new Error('Insufficient balance');
            }
            
            // ব্যালেন্স আপডেট করুন
            await connection.execute(
                'UPDATE users SET balance = balance - ? WHERE telegram_id = ?',
                [amount, telegramId]
            );
            
            // উত্তোলন হিস্টরিতে যোগ করুন
            await connection.execute(
                'INSERT INTO withdrawal_history (user_id, amount, method, account_number, status) VALUES ((SELECT id FROM users WHERE telegram_id = ?), ?, ?, ?, ?)',
                [telegramId, amount, method, account, 'pending']
            );
            
            // ট্রানজ্যাকশন কমিট করুন
            await connection.commit();
            
            // আপডেট করা ব্যালেন্স ফেরত দিন
            const [updatedUsers] = await connection.execute(
                'SELECT balance FROM users WHERE telegram_id = ?',
                [telegramId]
            );
            
            connection.release();
            
            res.json({
                success: true,
                balance: updatedUsers[0].balance
            });
        } catch (error) {
            // ট্রানজ্যাকশন রোলব্যাক করুন
            await connection.rollback();
            connection.release();
            throw error;
        }
    } catch (error) {
        console.error('Error processing withdrawal:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// রেফারেল বোনাস প্রয়োগ করুন
app.post('/api/apply-referral', authenticateToken, async (req, res) => {
    try {
        const { referrer_id } = req.body;
        const refereeId = req.user.id;
        const bonus = 0.01;
        
        // একই ব্যবহারকারী রেফার করতে পারে না
        if (parseInt(referrer_id) === parseInt(refereeId)) {
            return res.json({ success: false, message: 'Self-referral not allowed' });
        }
        
        // ট্রানজ্যাকশন শুরু করুন
        const connection = await pool.getConnection();
        await connection.beginTransaction();
        
        try {
            // রেফারার আছে কিনা চেক করুন
            const [referrers] = await connection.execute(
                'SELECT id FROM users WHERE telegram_id = ?',
                [referrer_id]
            );
            
            if (referrers.length === 0) {
                throw new Error('Referrer not found');
            }
            
            // রেফারারকে বোনাস দিন
            await connection.execute(
                'UPDATE users SET balance = balance + ?, referred_count = referred_count + 1 WHERE telegram_id = ?',
                [bonus, referrer_id]
            );
            
            // রেফারেল হিস্টরিতে যোগ করুন
            await connection.execute(
                'INSERT INTO referral_history (referrer_id, referee_id, amount) VALUES (?, ?, ?)',
                [referrer_id, refereeId, bonus]
            );
            
            // ট্রানজ্যাকশন কমিট করুন
            await connection.commit();
            connection.release();
            
            res.json({ success: true, bonus: bonus });
        } catch (error) {
            // ট্রানজ্যাকশন রোলব্যাক করুন
            await connection.rollback();
            connection.release();
            throw error;
        }
    } catch (error) {
        console.error('Error applying referral:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// থিম আপডেট করুন
app.post('/api/update-theme', authenticateToken, async (req, res) => {
    try {
        const { theme } = req.body;
        const telegramId = req.user.id;
        
        await pool.execute(
            'UPDATE users SET theme = ? WHERE telegram_id = ?',
            [theme, telegramId]
        );
        
        res.json({ success: true });
    } catch (error) {
        console.error('Error updating theme:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// রিওয়ার্ড হিস্টরি পান
app.get('/api/reward-history', authenticateToken, async (req, res) => {
    try {
        const telegramId = req.user.id;
        
        const [history] = await pool.execute(
            'SELECT rh.* FROM reward_history rh JOIN users u ON rh.user_id = u.id WHERE u.telegram_id = ? ORDER BY rh.created_at DESC LIMIT 10',
            [telegramId]
        );
        
        res.json(history);
    } catch (error) {
        console.error('Error fetching reward history:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// উত্তোলন হিস্টরি পান
app.get('/api/withdrawal-history', authenticateToken, async (req, res) => {
    try {
        const telegramId = req.user.id;
        
        const [history] = await pool.execute(
            'SELECT wh.* FROM withdrawal_history wh JOIN users u ON wh.user_id = u.id WHERE u.telegram_id = ? ORDER BY wh.created_at DESC LIMIT 10',
            [telegramId]
        );
        
        res.json(history);
    } catch (error) {
        console.error('Error fetching withdrawal history:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// রেফারেল তথ্য পান
app.get('/api/referral-info', authenticateToken, async (req, res) => {
    try {
        const telegramId = req.user.id;
        
        const [referrals] = await pool.execute(
            'SELECT rh.* FROM referral_history rh WHERE rh.referrer_id = ? ORDER BY rh.created_at DESC LIMIT 10',
            [telegramId]
        );
        
        res.json({ referrals });
    } catch (error) {
        console.error('Error fetching referral info:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// লিডারবোর্ড পান
app.get('/api/leaderboard', async (req, res) => {
    try {
        const [users] = await pool.execute(
            'SELECT telegram_id, username, ads_watched, total_earned FROM users ORDER BY total_earned DESC LIMIT 10'
        );
        
        res.json(users);
    } catch (error) {
        console.error('Error fetching leaderboard:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// এডমিন রাউটস

// SDK কনফিগারেশন পান
app.get('/api/admin/sdks', authenticateToken, authenticateAdmin, async (req, res) => {
    try {
        const [settings] = await pool.execute(
            'SELECT * FROM admin_settings WHERE setting_key = "ad_sdks"'
        );
        
        if (settings.length > 0) {
            res.json(JSON.parse(settings[0].setting_value));
        } else {
            res.json({
                ad1: '',
                ad2: '',
                ad3: '',
                ad4: ''
            });
        }
    } catch (error) {
        console.error('Error fetching SDKs:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// SDK কনফিগারেশন আপডেট করুন
app.post('/api/admin/update-sdks', authenticateToken, authenticateAdmin, async (req, res) => {
    try {
        const sdks = req.body;
        
        const jsonSdks = JSON.stringify(sdks);
        
        await pool.execute(
            'INSERT INTO admin_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = ?',
            ['ad_sdks', jsonSdks, jsonSdks]
        );
        
        res.json({ success: true });
    } catch (error) {
        console.error('Error updating SDKs:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ন্যূনতম উত্তোলন পরিমাণ আপডেট করুন
app.post('/api/admin/update-min-withdraw', authenticateToken, authenticateAdmin, async (req, res) => {
    try {
        const { min_withdraw_amount } = req.body;
        
        await pool.execute(
            'INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = ?',
            ['min_withdraw_amount', min_withdraw_amount.toString(), min_withdraw_amount.toString()]
        );
        
        res.json({ success: true });
    } catch (error) {
        console.error('Error updating min withdraw amount:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// উত্তোলন রিকোয়েস্ট পান
app.get('/api/admin/withdrawal-requests', authenticateToken, authenticateAdmin, async (req, res) => {
    try {
        const [requests] = await pool.execute(`
            SELECT wh.*, u.username, u.telegram_id as user_id 
            FROM withdrawal_history wh 
            JOIN users u ON wh.user_id = u.id 
            ORDER BY wh.created_at DESC
        `);
        
        res.json(requests);
    } catch (error) {
        console.error('Error fetching withdrawal requests:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// উত্তোলন অনুমোদন করুন
app.post('/api/admin/approve-withdrawal', authenticateToken, authenticateAdmin, async (req, res) => {
    try {
        const { request_id } = req.body;
        
        await pool.execute(
            'UPDATE withdrawal_history SET status = "completed" WHERE id = ?',
            [request_id]
        );
        
        res.json({ success: true });
    } catch (error) {
        console.error('Error approving withdrawal:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// উত্তোলন প্রত্যাখ্যান করুন
app.post('/api/admin/reject-withdrawal', authenticateToken, authenticateAdmin, async (req, res) => {
    try {
        const { request_id } = req.body;
        
        // ট্রানজ্যাকশন শুরু করুন
        const connection = await pool.getConnection();
        await connection.beginTransaction();
        
        try {
            // উত্তোলন রিকোয়েস্ট পান
            const [requests] = await connection.execute(
                'SELECT user_id, amount FROM withdrawal_history WHERE id = ?',
                [request_id]
            );
            
            if (requests.length === 0) {
                throw new Error('Withdrawal request not found');
            }
            
            const { user_id, amount } = requests[0];
            
            // ব্যবহারকারীর ব্যালেন্সে টাকা ফেরত দিন
            await connection.execute(
                'UPDATE users SET balance = balance + ? WHERE id = ?',
                [amount, user_id]
            );
            
            // উত্তোলন স্ট্যাটাস আপডেট করুন
            await connection.execute(
                'UPDATE withdrawal_history SET status = "rejected" WHERE id = ?',
                [request_id]
            );
            
            // ট্রানজ্যাকশন কমিট করুন
            await connection.commit();
            connection.release();
            
            res.json({ success: true });
        } catch (error) {
            // ট্রানজ্যাকশন রোলব্যাক করুন
            await connection.rollback();
            connection.release();
            throw error;
        }
    } catch (error) {
        console.error('Error rejecting withdrawal:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// সিস্টেম স্ট্যাটাস পান
app.get('/api/admin/stats', authenticateToken, authenticateAdmin, async (req, res) => {
    try {
        const [userCount] = await pool.execute('SELECT COUNT(*) as count FROM users');
        const [adsWatched] = await pool.execute('SELECT SUM(ads_watched) as total FROM users');
        const [withdrawals] = await pool.execute('SELECT SUM(amount) as total FROM withdrawal_history WHERE status = "completed"');
        const [referrals] = await pool.execute('SELECT COUNT(*) as count FROM referral_history');
        
        res.json({
            total_users: userCount[0].count,
            total_ads_watched: adsWatched[0].total || 0,
            total_withdrawals: withdrawals[0].total || 0,
            total_referrals: referrals[0].count
        });
    } catch (error) {
        console.error('Error fetching stats:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ডেটাবেস টেবিল তৈরি করুন (শুধুমাত্র প্রথমবারের জন্য)
async function initializeDatabase() {
    try {
        // users টেবিল
        await pool.execute(`
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                telegram_id BIGINT UNIQUE NOT NULL,
                username VARCHAR(255),
                first_name VARCHAR(255),
                last_name VARCHAR(255),
                balance DECIMAL(10, 6) DEFAULT 0,
                ads_watched INT DEFAULT 0,
                total_earned DECIMAL(10, 6) DEFAULT 0,
                referred_count INT DEFAULT 0,
                theme VARCHAR(10) DEFAULT 'light',
                is_admin BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);
        
        // reward_history টেবিল
        await pool.execute(`
            CREATE TABLE IF NOT EXISTS reward_history (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                ad_id VARCHAR(50) NOT NULL,
                amount DECIMAL(10, 6) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);
        
        // withdrawal_history টেবিল
        await pool.execute(`
            CREATE TABLE IF NOT EXISTS withdrawal_history (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                amount DECIMAL(10, 6) NOT NULL,
                method VARCHAR(50) NOT NULL,
                account_number VARCHAR(255) NOT NULL,
                status ENUM('pending', 'completed', 'rejected') DEFAULT 'pending',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);
        
        // referral_history টেবিল
        await pool.execute(`
            CREATE TABLE IF NOT EXISTS referral_history (
                id INT AUTO_INCREMENT PRIMARY KEY,
                referrer_id BIGINT NOT NULL,
                referee_id BIGINT NOT NULL,
                amount DECIMAL(10, 6) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);
        
        // admin_settings টেবিল
        await pool.execute(`
            CREATE TABLE IF NOT EXISTS admin_settings (
                id INT AUTO_INCREMENT PRIMARY KEY,
                setting_key VARCHAR(100) UNIQUE NOT NULL,
                setting_value TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);
        
        // system_settings টেবিল
        await pool.execute(`
            CREATE TABLE IF NOT EXISTS system_settings (
                id INT AUTO_INCREMENT PRIMARY KEY,
                setting_key VARCHAR(100) UNIQUE NOT NULL,
                setting_value TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);
        
        // সিস্টেম সেটিংস ইনিশিয়ালাইজ করুন
        await pool.execute(`
            INSERT INTO system_settings (setting_key, setting_value) 
            VALUES ('min_withdraw_amount', '5.00')
            ON DUPLICATE KEY UPDATE setting_value = '5.00'
        `);
        
        console.log('Database initialized successfully');
    } catch (error) {
        console.error('Error initializing database:', error);
    }
}

// সার্ভার শুরু করুন
app.listen(PORT, async () => {
    console.log(`Server is running on port ${PORT}`);
    await initializeDatabase();
});
// MongoDB সংযোগ
const mongoose = require('mongoose');
mongoose.connect(process.env.MONGODB_URI)
  .then(() => console.log('MongoDB connected successfully'))
  .catch(err => console.error('MongoDB connection error:', err));

// MongoDB মডেলগুলি
const User = mongoose.model('User', new mongoose.Schema({
  telegram_id: { type: Number, unique: true, required: true },
  username: String,
  first_name: String,
  last_name: String,
  balance: { type: Number, default: 0 },
  ads_watched: { type: Number, default: 0 },
  total_earned: { type: Number, default: 0 },
  referred_count: { type: Number, default: 0 },
  theme: { type: String, default: 'light' },
  is_admin: { type: Boolean, default: false },
  created_at: { type: Date, default: Date.now },
  updated_at: { type: Date, default: Date.now }
}));

const RewardHistory = mongoose.model('RewardHistory', new mongoose.Schema({
  user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  ad_id: { type: String, required: true },
  amount: { type: Number, required: true },
  created_at: { type: Date, default: Date.now }
}));

// অন্যান্য মডেলগুলি একইভাবে সংজ্ঞায়িত...