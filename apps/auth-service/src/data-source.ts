import 'reflect-metadata';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { DataSource } from 'typeorm';
import { User } from './entities/user.entity';
import { RefreshToken } from './entities/refresh-token.entity';
import { EmailVerification } from './entities/email-verification.entity';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
if (!process.env.AUTH_DB_URL) {
  dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
}
if (!process.env.AUTH_DB_URL) {
  dotenv.config({ path: path.resolve(process.cwd(), '.env') });
}

const authDbUrl = process.env.AUTH_DB_URL;
if (!authDbUrl) {
  throw new Error('Thiếu biến môi trường bắt buộc: AUTH_DB_URL');
}

const hasSsl = authDbUrl.includes('ssl-mode=REQUIRED');

export const AuthDataSource = new DataSource({
  type: 'mysql',
  url: authDbUrl,
  entities: [User, RefreshToken, EmailVerification],
  migrations: [path.join(__dirname, 'migrations', '*{.ts,.js}')],
  synchronize: false,
  logging: false,
  ssl: hasSsl ? { rejectUnauthorized: false } : false,
});
