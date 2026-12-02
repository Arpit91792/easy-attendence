import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { env } from '../config/env';
import { User } from '../models/User';

async function createAdmin() {
  const email = (process.env.ADMIN_EMAIL || env.LOCAL_ADMIN_EMAIL).trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || env.LOCAL_ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME?.trim() || env.LOCAL_ADMIN_NAME;

  if (!email || !password || password.length < 6) {
    throw new Error(
      'Set LOCAL_ADMIN_EMAIL and LOCAL_ADMIN_PASSWORD (at least 6 characters) before seeding.'
    );
  }
  if (!env.MONGODB_URI) {
    throw new Error(
      'MongoDB Atlas is required to persist an admin account. Configure MONGODB_URI in backend/.env.'
    );
  }

  await mongoose.connect(env.MONGODB_URI);
  const existingAdmin = await User.findOne({ role: 'SUPER_ADMIN' });
  const existingEmail = await User.exists({
    email,
    ...(existingAdmin ? { _id: { $ne: existingAdmin._id } } : {}),
  });
  if (existingEmail) throw new Error('The requested admin email is already in use.');

  const passwordHash = await bcrypt.hash(password, env.BCRYPT_ROUNDS);
  if (existingAdmin) {
    existingAdmin.name = name;
    existingAdmin.email = email;
    existingAdmin.password = passwordHash;
    await existingAdmin.save();
    console.log(`Updated Super Admin account for ${email}.`);
  } else {
    await User.create({
      name,
      email,
      password: passwordHash,
      role: 'SUPER_ADMIN',
      isActive: true,
    });
    console.log(`Created initial Super Admin account for ${email}.`);
  }
}

createAdmin()
  .catch((error) => {
    console.error('[CreateAdmin] Failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
