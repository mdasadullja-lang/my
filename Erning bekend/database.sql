-- ডেটাবেস তৈরি করুন
CREATE DATABASE IF NOT EXISTS adreward_db;

-- ব্যবহারকারী টেবিল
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
);

-- রিওয়ার্ড হিস্টরি টেবিল
CREATE TABLE IF NOT EXISTS reward_history (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    ad_id VARCHAR(50) NOT NULL,
    amount DECIMAL(10, 6) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- উত্তোলন হিস্টরি টেবিল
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
);

-- রেফারেল হিস্টরি টেবিল
CREATE TABLE IF NOT EXISTS referral_history (
    id INT AUTO_INCREMENT PRIMARY KEY,
    referrer_id BIGINT NOT NULL,
    referee_id BIGINT NOT NULL,
    amount DECIMAL(10, 6) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- এডমিন সেটিংস টেবিল
CREATE TABLE IF NOT EXISTS admin_settings (
    id INT AUTO_INCREMENT PRIMARY KEY,
    setting_key VARCHAR(100) UNIQUE NOT NULL,
    setting_value TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- সিস্টেম সেটিংস টেবিল
CREATE TABLE IF NOT EXISTS system_settings (
    id INT AUTO_INCREMENT PRIMARY KEY,
    setting_key VARCHAR(100) UNIQUE NOT NULL,
    setting_value TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- সিস্টেম সেটিংস ইনিশিয়ালাইজ করুন
INSERT INTO system_settings (setting_key, setting_value) VALUES ('min_withdraw_amount', '5.00');

-- প্রথম এডমিন ব্যবহারকারী যোগ করুন (আপনার টেলিগ্রাম আইডি দিয়ে পরিবর্তন করুন)
INSERT INTO users (telegram_id, username, first_name, last_name, is_admin) 
VALUES (8457318925, 'admin', 'Admin', 'User', TRUE) 
ON DUPLICATE KEY UPDATE is_admin = TRUE;