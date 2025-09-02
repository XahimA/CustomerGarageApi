// setupDatabase.js
// Run this file to create the Cosmos DB database and containers for SERVERLESS accounts
// Usage: node setupDatabase.js

require('dotenv').config();
const { CosmosClient } = require('@azure/cosmos');

// Cosmos client configuration
const cosmos = new CosmosClient({
  endpoint: process.env.COSMOS_ENDPOINT,
  key: process.env.COSMOS_KEY,
});

const dbId = process.env.COSMOS_DB || 'customer-garage';
const ordersContainerId = process.env.COSMOS_CONTAINER || 'Orders';
const mechanicsContainerId = process.env.COSMOS_MECHANICS_CONTAINER || 'Mechanics';

async function setupDatabase() {
  try {
    console.log('🚀 Starting Cosmos DB setup for SERVERLESS account...');
    console.log(`Database: ${dbId}`);
    console.log(`Orders Container: ${ordersContainerId}`);
    console.log(`Mechanics Container: ${mechanicsContainerId}`);
    console.log('');

    // Test connection first
    console.log('🔍 Testing Cosmos DB connection...');
    const { resource: account } = await cosmos.getDatabaseAccount();
    console.log(`✅ Connected to Cosmos DB account: ${account.id || 'serverless-account'}`);
    console.log('');

    // Create database WITHOUT throughput (serverless mode)
    console.log(`📦 Creating database: ${dbId}...`);
    const { database } = await cosmos.databases.createIfNotExists({
      id: dbId
      // NO throughput for serverless accounts
    });
    console.log(`✅ Database "${dbId}" is ready`);

    // Create Orders container
    console.log(`📋 Creating container: ${ordersContainerId}...`);
    const { container: ordersContainer } = await database.containers.createIfNotExists({
      id: ordersContainerId,
      partitionKey: {
        paths: ['/customerId'],
        kind: 'Hash'
      },
      indexingPolicy: {
        indexingMode: 'consistent',
        includedPaths: [
          {
            path: '/*'
          }
        ],
        excludedPaths: [
          {
            path: '/"_etag"/?'
          }
        ],
        spatialIndexes: [
          {
            path: '/locationGeo/*',
            types: ['Point']
          }
        ]
      }
    });
    console.log(`✅ Container "${ordersContainerId}" is ready with spatial indexing`);

    // Create Mechanics container
    console.log(`🔧 Creating container: ${mechanicsContainerId}...`);
    const { container: mechanicsContainer } = await database.containers.createIfNotExists({
      id: mechanicsContainerId,
      partitionKey: {
        paths: ['/userId'],
        kind: 'Hash'
      },
      indexingPolicy: {
        indexingMode: 'consistent',
        includedPaths: [
          {
            path: '/*'
          }
        ],
        excludedPaths: [
          {
            path: '/"_etag"/?'
          }
        ],
        spatialIndexes: [
          {
            path: '/lastKnownLocationGeo/*',
            types: ['Point']
          }
        ]
      }
    });
    console.log(`✅ Container "${mechanicsContainerId}" is ready with spatial indexing`);

    console.log('');
    console.log('🎉 Database setup completed successfully!');
    console.log('');
    console.log('📊 Summary:');
    console.log(`   Account Type: Serverless`);
    console.log(`   Database: ${dbId}`);
    console.log(`   Orders Container: ${ordersContainerId} (partition: /customerId)`);
    console.log(`   Mechanics Container: ${mechanicsContainerId} (partition: /userId)`);
    console.log('   Spatial indexing enabled for location queries');
    console.log('   Pay-per-request billing (no reserved throughput)');
    console.log('');
    console.log('✅ You can now run your main application: node index.js');

  } catch (error) {
    console.error('❌ Database setup failed:', error);
    
    if (error.code === 401) {
      console.error('🔑 Authentication failed. Please check:');
      console.error('   - COSMOS_ENDPOINT in your .env file');
      console.error('   - COSMOS_KEY in your .env file');
    } else if (error.code === 403) {
      console.error('🚫 Permission denied. Please check:');
      console.error('   - Your Cosmos DB account permissions');
      console.error('   - The access key is not read-only');
    } else if (error.code === 404) {
      console.error('🔍 Resource not found. Please check:');
      console.error('   - COSMOS_ENDPOINT URL is correct');
      console.error('   - Cosmos DB account exists and is active');
    } else if (error.code === 400 && error.message?.includes('throughput')) {
      console.error('💡 Throughput configuration issue:');
      console.error('   - Your account appears to be serverless');
      console.error('   - This script is now configured for serverless accounts');
      console.error('   - If you have a provisioned account, contact support');
    }
    
    process.exit(1);
  }
}

// Validate environment variables
function validateEnvironment() {
  const required = ['COSMOS_ENDPOINT', 'COSMOS_KEY'];
  const missing = required.filter(key => !process.env[key]);
  
  if (missing.length > 0) {
    console.error('❌ Missing required environment variables:');
    missing.forEach(key => console.error(`   - ${key}`));
    console.error('');
    console.error('Please add these to your .env file:');
    console.error('COSMOS_ENDPOINT=https://your-account.documents.azure.com:443/');
    console.error('COSMOS_KEY=your-cosmos-primary-key');
    console.error('COSMOS_DB=customer-garage');
    console.error('COSMOS_CONTAINER=Orders');
    console.error('COSMOS_MECHANICS_CONTAINER=Mechanics');
    process.exit(1);
  }
}

// Run setup
if (require.main === module) {
  validateEnvironment();
  setupDatabase().catch(console.error);
}

module.exports = { setupDatabase };
