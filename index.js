const express = require('express');
const admin = require('firebase-admin');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

// Initialize Firebase Admin SDK
const serviceAccount = require('./firebase-service-account.json');

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

// Store multiple device tokens by user
let deviceTokens = {};
if (process.env.NODE_ENV !== "production") {
  require("dotenv").config();
}

// Register device token with user
app.post('/register/:user', (req, res) => {
  const user = req.params.user;
  const token = req.body.token;
  
  deviceTokens[user] = token;
  console.log(`Device registered for user ${user}:`, token?.substring(0, 20) + '...');
  console.log('Current registered users:', Object.keys(deviceTokens));
  
  res.json({ 
    success: true, 
    message: `Token registered for user: ${user}`,
    registeredUsers: Object.keys(deviceTokens)
  });
});

// API to trigger ringtone for specific user
app.get('/ring/:user', async (req, res) => {
  const user = req.params.user;
  const deviceToken = deviceTokens[user];
  
  if (!deviceToken) {
    console.log(`No device registered for user: ${user}`);
    console.log('Available users:', Object.keys(deviceTokens));
    return res.json({ 
      error: `No device registered for user: ${user}`,
      availableUsers: Object.keys(deviceTokens)
    });
  }

  const message = {
    token: deviceToken,
    data: {
      type: 'ring',
      user: user,
      timestamp: Date.now().toString()
    },
    android: {
      priority: 'high',
    }
  };

  try {
    await admin.messaging().send(message);
    console.log(`Ring notification sent to user: ${user}!`);
    res.json({ 
      success: true, 
      message: `Ring sent to user: ${user}!`,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error sending notification:', error);
    res.json({ error: error.message });
  }
});

// Get all registered users
app.get('/users', (req, res) => {
  res.json({ 
    registeredUsers: Object.keys(deviceTokens),
    count: Object.keys(deviceTokens).length
  });
});
app.listen(3000, '0.0.0.0', () => {
  console.log('======================================');
  console.log(' Server running on port 3000');
  console.log(' Public APIs available at:');
  console.log(` Register: POST http://20.40.57.68:3000/register/{user}`);
  console.log(` Ring: GET http://20.40.57.68:3000/ring/{user}`);
  console.log(` Users: GET http://20.40.57.68:3000/users`);
  console.log('======================================');
});

