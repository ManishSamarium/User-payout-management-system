/**
 * Seed script — loads the reference Sales Table data from the assignment.
 * 
 * Creates:
 * - 1 user ("John Doe")
 * - 3 pending sales, ₹40 each (BrandA, BrandB, BrandC)
 * 
 * Usage: node src/seed.js
 * Or via API: POST /api/users + POST /api/sales
 */

const userRepo = require('./repositories/UserRepository');
const saleRepo = require('./repositories/SaleRepository');

function seed() {
  console.log('🌱 Seeding database with reference data...\n');

  // Create user
  const user = userRepo.create({
    id: 'user1',
    name: 'John Doe',
    email: 'john@example.com',
  });
  console.log(`  ✅ Created user: ${user.name} (${user.id})`);

  // Create 3 pending sales, ₹40 each
  const salesData = [
    { id: 'sale1', userId: user.id, brand: 'BrandA', earnings: 40 },
    { id: 'sale2', userId: user.id, brand: 'BrandB', earnings: 40 },
    { id: 'sale3', userId: user.id, brand: 'BrandC', earnings: 40 },
  ];

  for (const data of salesData) {
    const sale = saleRepo.create(data);
    console.log(`  ✅ Created sale: ${sale.id} — ${sale.brand} — ₹${sale.earnings} (${sale.status})`);
  }

  console.log('\n🌱 Seeding complete!\n');
  console.log('  Total pending sales: 3');
  console.log('  Total pending earnings: ₹120');
  console.log('  Expected advance payout: ₹12 (₹4 per sale)\n');

  return { user, sales: salesData };
}

// Run directly if called as a script
if (require.main === module) {
  seed();
}

module.exports = seed;
