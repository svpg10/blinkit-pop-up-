/**
 * db/client.js — Prisma client singleton.
 * Prevents multiple instances during hot-reload in development.
 */

const { PrismaClient } = require('@prisma/client');

let prisma;

if (process.env.NODE_ENV === 'production') {
  prisma = new PrismaClient();
} else {
  // Reuse client across hot-reloads in development
  if (!global.__prismaClient) {
    global.__prismaClient = new PrismaClient({
      log: ['warn', 'error']
    });
  }
  prisma = global.__prismaClient;
}

module.exports = prisma;
