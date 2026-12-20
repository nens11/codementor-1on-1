import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    // Online hosts give one DATABASE_URL and need SSL. Set SQL_SSL=true there.
    const ssl = process.env['SQL_SSL'] === 'true' ? { rejectUnauthorized: false } : undefined;
    const connectionString = process.env['DATABASE_URL'];

    global._postgresPool = new Pool(
      connectionString
        ? {
            connectionString,
            ssl,
            max: 10,
            connectionTimeoutMillis: 15000,
          }
        : {
            host: process.env['SQL_HOST'],
            port: Number(process.env['SQL_PORT']) || 5432,
            user: process.env['SQL_USER'],
            password: process.env['SQL_PASSWORD'],
            database: process.env['SQL_DB_NAME'],
            ssl,
            max: 10,
            connectionTimeoutMillis: 15000,
          },
    );

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });