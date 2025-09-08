require('dotenv').config();
const mongoose = require('mongoose');

async function setupDatabase() {
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('MongoDB connected for setup');
    
    // ডিফল্ট এডমিন ব্যবহারকারী তৈরি করুন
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
    
    // এডমিন ব্যবহারকারী তৈরি করুন (আপনার টেলিগ্রাম আইডি দিয়ে পরিবর্তন করুন)
    const adminUser = await User.findOneAndUpdate(
      { telegram_id: 123456 },
      {
        telegram_id: 123456,
        username: 'admin',
        first_name: 'Admin',
        last_name: 'User',
        is_admin: true
      },
      { upsert: true, new: true }
    );
    
    console.log('Admin user created:', adminUser);
    
    // সিস্টেম সেটিংস তৈরি করুন
    const SystemSetting = mongoose.model('SystemSetting', new mongoose.Schema({
      key: { type: String, unique: true, required: true },
      value: { type: mongoose.Schema.Types.Mixed, required: true },
      created_at: { type: Date, default: Date.now },
      updated_at: { type: Date, default: Date.now }
    }));
    
    await SystemSetting.findOneAndUpdate(
      { key: 'min_withdraw_amount' },
      { key: 'min_withdraw_amount', value: 5.00 },
      { upsert: true }
    );
    
    console.log('Database setup completed successfully');
    process.exit(0);
  } catch (error) {
    console.error('Database setup error:', error);
    process.exit(1);
  }
}

setupDatabase();