/**
 * prisma/seed.js — Seeds the Platform table with the 5 supported platforms.
 * Run with: node prisma/seed.js
 */

const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const platforms = [
  {
    name: 'amazon',
    type: 'ecommerce',
    baseUrl: 'https://www.amazon.in'
  },
  {
    name: 'flipkart',
    type: 'ecommerce',
    baseUrl: 'https://www.flipkart.com'
  },
  {
    name: 'blinkit',
    type: 'quick_commerce',
    baseUrl: 'https://blinkit.com'
  },
  {
    name: 'zepto',
    type: 'quick_commerce',
    baseUrl: 'https://www.zeptonow.com'
  },
  {
    name: 'instamart',
    type: 'quick_commerce',
    baseUrl: 'https://www.swiggy.com/instamart'
  }
];

async function seed() {
  console.log('🌱 Seeding platforms...');

  for (const platform of platforms) {
    await prisma.platform.upsert({
      where: { name: platform.name },
      update: platform,
      create: platform
    });
    console.log(`  ✓ ${platform.name}`);
  }

  console.log('✅ Seeding complete.');
}

seed()
  .catch((e) => {
    console.error('❌ Seed error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
