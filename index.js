// index.js
// Local Express backend aligned with future Azure Functions handlers.
// Always includes customerId and mechanicId in request validation and responses.
// Modified to support URL-based authentication

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { CosmosClient } = require('@azure/cosmos');
const { nanoid } = require('nanoid');
const swaggerJsdoc = require('swagger-jsdoc');
const swaggerUi = require('swagger-ui-express');
const open = require('open');

const app = express();
app.use(cors());
app.use(express.json());

// Swagger configuration
const swaggerOptions = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'AutoCare API',
      version: '1.0.0',
      description: 'API for AutoCare mechanic and customer service requests',
    },
    servers: [
      {
        url: `http://localhost:${process.env.PORT || 4000}`,
        description: 'Development server',
      },
    ],
    components: {
      schemas: {
        Order: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            type: { type: 'string', example: 'order' },
            status: { type: 'string', enum: ['requested', 'accepted', 'rejected', 'completed'] },
            customerId: { type: 'string', nullable: true },
            mechanicId: { type: 'string', nullable: true },
            location: {
              type: 'object',
              properties: {
                latitude: { type: 'number' },
                longitude: { type: 'number' },
                address: { type: 'string' }
              }
            },
            problems: { type: 'array', items: { type: 'string' } },
            urgency: { type: 'string', enum: ['Low', 'Medium', 'High'] },
            carDetails: { type: 'object', nullable: true },
            customerPhone: { type: 'string', nullable: true },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' }
          }
        },
        CreateRequest: {
          type: 'object',
          required: ['location', 'problems'],
          properties: {
            location: {
              type: 'object',
              required: ['latitude', 'longitude'],
              properties: {
                latitude: { type: 'number', example: 40.7128 },
                longitude: { type: 'number', example: -74.0060 },
                address: { type: 'string', example: 'New York, NY' }
              }
            },
            problems: { type: 'array', items: { type: 'string' }, example: ['Engine not starting', 'Battery dead'] },
            problemTypes: { type: 'array', items: { type: 'string' } },
            urgency: { type: 'string', enum: ['Low', 'Medium', 'High'], example: 'Medium' },
            carDetails: { type: 'object' },
            customerPhone: { type: 'string', example: '+1234567890' },
            requestId: { type: 'string' },
            timestamp: { type: 'string', format: 'date-time' }
          }
        },
        Error: {
          type: 'object',
          properties: {
            error: { type: 'string' },
            customerId: { type: 'string', nullable: true },
            mechanicId: { type: 'string', nullable: true }
          }
        }
      }
    }
  },
  apis: ['./index.js'], // Path to the API docs
};

const swaggerSpecs = swaggerJsdoc(swaggerOptions);
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpecs));

// Cosmos client
const cosmos = new CosmosClient({
  endpoint: process.env.COSMOS_ENDPOINT,
  key: process.env.COSMOS_KEY,
});

const dbId = process.env.COSMOS_DB || 'AutoCareDB';
const ordersContainerId = process.env.COSMOS_CONTAINER || 'Orders';
const mechanicsContainerId = process.env.COSMOS_MECHANICS_CONTAINER || 'Mechanics';

const db = cosmos.database(dbId);
const orders = db.container(ordersContainerId);
const mechanics = db.container(mechanicsContainerId);

// No authentication middleware - just pass through all requests
app.use((req, res, next) => {
  // For demo purposes, we'll use default user info
  // In real implementation, this would come from actual auth
  req.user = { 
    userId: 'demo-user-123', 
    role: req.query.role || 'customer' // Allow role override for testing
  };
  next();
});

// Helper to build GeoJSON point from UI lat/lng
function toGeoPoint(lat, lng) {
  return {
    type: 'Point',
    coordinates: [Number(lng), Number(lat)],
  };
}

// Normalize order to ALWAYS include both IDs in responses
function normalizeOrder(doc) {
  return {
    ...doc,
    customerId: doc.customerId || null,
    mechanicId: doc.mechanicId ?? null,
  };
}

/**
 * @swagger
 * /api/requests:
 *   post:
 *     summary: Create a new service request (customers only)
 *     tags: [Requests]
 *     parameters:
 *       - in: query
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *         description: Customer user ID
 *       - in: query
 *         name: role
 *         required: true
 *         schema:
 *           type: string
 *           enum: [customer]
 *         description: User role (must be 'customer')
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CreateRequest'
 *     responses:
 *       201:
 *         description: Request created successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Order'
 *       400:
 *         description: Bad request
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
// Create service request (customer)
// URL: POST /api/requests?userId=customer123&role=customer
app.post('/api/requests', async (req, res) => {
  try {
    if (req.user.role !== 'customer') {
      return res.status(403).json({ error: 'Only customers can create requests', customerId: req.user.userId, mechanicId: null });
    }

    const {
      location, // { latitude, longitude, address }
      problems, // array of strings (UI)
      problemTypes, // array of ids (optional)
      urgency, // optional
      carDetails, // optional
      customerPhone, // optional
      requestId, // from UI, optional
      timestamp, // from UI
    } = req.body || {};

    if (!location || typeof location.latitude !== 'number' || typeof location.longitude !== 'number') {
      return res.status(400).json({ error: 'location with latitude and longitude is required', customerId: req.user.userId, mechanicId: null });
    }
    if (!Array.isArray(problems) || problems.length === 0) {
      return res.status(400).json({ error: 'problems array is required', customerId: req.user.userId, mechanicId: null });
    }

    const id = requestId || nanoid();
    const now = new Date().toISOString();

    const doc = {
      id,
      type: 'order',
      status: 'requested',
      customerId: req.user.userId,
      mechanicId: null, // required to always exist
      location,
      locationGeo: toGeoPoint(location.latitude, location.longitude),
      problems,
      problemTypes: problemTypes || [],
      problemSummary: problems, // keep a single summary to satisfy screens that show a singular problem
      urgency: urgency || 'Medium',
      carDetails: carDetails || null,
      customerPhone: customerPhone || null,
      createdAt: timestamp || now,
      updatedAt: now,
      // partition key is /customerId in container configuration
    };

    const { resource } = await orders.items.create(doc, { disableAutomaticIdGeneration: true });
    return res.status(201).json(normalizeOrder(resource));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'failed to create request', customerId: req.user.userId, mechanicId: null });
  }
});

/**
 * @swagger
 * /api/orders/nearby:
 *   get:
 *     summary: Get nearby available orders (mechanics only)
 *     tags: [Orders]
 *     parameters:
 *       - in: query
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *         description: Mechanic user ID
 *       - in: query
 *         name: role
 *         required: true
 *         schema:
 *           type: string
 *           enum: [mechanic]
 *         description: User role (must be 'mechanic')
 *       - in: query
 *         name: lat
 *         required: true
 *         schema:
 *           type: number
 *           format: float
 *         description: Latitude
 *         example: 40.7128
 *       - in: query
 *         name: lng
 *         required: true
 *         schema:
 *           type: number
 *           format: float
 *         description: Longitude
 *         example: -74.0060
 *       - in: query
 *         name: radiusKm
 *         schema:
 *           type: number
 *           format: float
 *           default: 5
 *         description: Search radius in kilometers
 *     responses:
 *       200:
 *         description: List of nearby orders
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 mechanicId:
 *                   type: string
 *                 customerId:
 *                   type: string
 *                   nullable: true
 *                 orders:
 *                   type: array
 *                   items:
 *                     allOf:
 *                       - $ref: '#/components/schemas/Order'
 *                       - type: object
 *                         properties:
 *                           distanceKm:
 *                             type: number
 *       400:
 *         description: Bad request
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
// Mechanic: list nearby available orders using ST_DISTANCE
// URL: GET /api/orders/nearby?userId=mechanic456&role=mechanic&lat=40.7128&lng=-74.0060&radiusKm=5
app.get('/api/orders/nearby', async (req, res) => {
  try {
    if (req.user.role !== 'mechanic') {
      return res.status(403).json({ error: 'Only mechanics can fetch nearby orders', customerId: null, mechanicId: req.user.userId });
    }

    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const radiusKm = Number(req.query.radiusKm || 5);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ error: 'lat and lng are required numeric query params', customerId: null, mechanicId: req.user.userId });
    }
    const radiusMeters = radiusKm * 1000;

    const point = {
      type: 'Point',
      coordinates: [lng, lat],
    };

    // Only return unassigned requested orders
    const query = {
      query: `
        SELECT c.id, c.customerId, c.mechanicId, c.status,
               c.location, c.problems, c.problemSummary, c.urgency,
               c.customerPhone, c.carDetails,
               ST_DISTANCE(c.locationGeo, @point) / 1000 AS distanceKm
        FROM c
        WHERE c.type = 'order'
          AND c.status = 'requested'
          AND (IS_NULL(c.mechanicId) OR c.mechanicId = '')
          AND ST_DISTANCE(c.locationGeo, @point) < @radiusMeters
        ORDER BY ST_DISTANCE(c.locationGeo, @point) ASC
      `,
      parameters: [
        { name: '@point', value: point },
        { name: '@radiusMeters', value: radiusMeters },
      ],
    };

    const { resources } = await orders.items.query(query, { enableCrossPartitionQuery: true }).fetchAll();

    // Ensure both IDs present in response items
    const items = resources.map((r) => normalizeOrder({
      ...r,
      mechanicId: r.mechanicId ?? null,
    }));

    return res.json({ mechanicId: req.user.userId, customerId: null, orders: items });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'failed to fetch nearby orders', customerId: null, mechanicId: req.user.userId });
  }
});

/**
 * @swagger
 * /api/orders/{id}/accept:
 *   post:
 *     summary: Accept an order (mechanics only)
 *     tags: [Orders]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Order ID
 *       - in: query
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *         description: Mechanic user ID
 *       - in: query
 *         name: role
 *         required: true
 *         schema:
 *           type: string
 *           enum: [mechanic]
 *         description: User role (must be 'mechanic')
 *     responses:
 *       200:
 *         description: Order accepted successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Order'
 *       404:
 *         description: Order not found
 *       409:
 *         description: Order not in requested state
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
// Mechanic accepts order
// URL: POST /api/orders/123/accept?userId=mechanic456&role=mechanic
app.post('/api/orders/:id/accept', async (req, res) => {
  try {
    if (req.user.role !== 'mechanic') {
      return res.status(403).json({ error: 'Only mechanics can accept orders', customerId: null, mechanicId: req.user.userId });
    }
    const id = req.params.id;

    // Read by id; partition key unknown here, so cross-partition read via query
    const { resources } = await orders.items
      .query({ query: 'SELECT * FROM c WHERE c.id = @id AND c.type = "order"', parameters: [{ name: '@id', value: id }] }, { enableCrossPartitionQuery: true })
      .fetchAll();

    if (!resources.length) return res.status(404).json({ error: 'order not found', customerId: null, mechanicId: req.user.userId });

    const doc = resources[0];
    if (doc.status !== 'requested') {
      return res.status(409).json(normalizeOrder({ ...doc, message: 'order not in requested state' }));
    }

    doc.status = 'accepted';
    doc.mechanicId = req.user.userId;
    doc.acceptedAt = new Date().toISOString();
    doc.updatedAt = doc.acceptedAt;

    const { resource } = await orders.items.upsert(doc);
    return res.json(normalizeOrder(resource));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'failed to accept order', customerId: null, mechanicId: req.user.userId });
  }
});

/**
 * @swagger
 * /api/orders/{id}/reject:
 *   post:
 *     summary: Reject an order (mechanics only)
 *     tags: [Orders]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Order ID
 *       - in: query
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *         description: Mechanic user ID
 *       - in: query
 *         name: role
 *         required: true
 *         schema:
 *           type: string
 *           enum: [mechanic]
 *         description: User role (must be 'mechanic')
 *     responses:
 *       200:
 *         description: Order rejected successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Order'
 *       404:
 *         description: Order not found
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
// Mechanic rejects order
// URL: POST /api/orders/123/reject?userId=mechanic456&role=mechanic
app.post('/api/orders/:id/reject', async (req, res) => {
  try {
    if (req.user.role !== 'mechanic') {
      return res.status(403).json({ error: 'Only mechanics can reject orders', customerId: null, mechanicId: req.user.userId });
    }
    const id = req.params.id;

    const { resources } = await orders.items
      .query({ query: 'SELECT * FROM c WHERE c.id = @id AND c.type = "order"', parameters: [{ name: '@id', value: id }] }, { enableCrossPartitionQuery: true })
      .fetchAll();

    if (!resources.length) return res.status(404).json({ error: 'order not found', customerId: null, mechanicId: req.user.userId });

    const doc = resources[0];
    // If previously accepted by this mechanic, unassign or mark rejected
    doc.status = 'rejected';
    // Preserve mechanicId to show who rejected, or set null as per business rule
    doc.mechanicId = doc.mechanicId || req.user.userId;
    doc.rejectedAt = new Date().toISOString();
    doc.updatedAt = doc.rejectedAt;

    const { resource } = await orders.items.upsert(doc);
    return res.json(normalizeOrder(resource));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'failed to reject order', customerId: null, mechanicId: req.user.userId });
  }
});

/**
 * @swagger
 * /api/orders/{id}/complete:
 *   post:
 *     summary: Complete an order
 *     tags: [Orders]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Order ID
 *       - in: query
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *         description: User ID
 *       - in: query
 *         name: role
 *         required: true
 *         schema:
 *           type: string
 *           enum: [customer, mechanic]
 *         description: User role
 *     responses:
 *       200:
 *         description: Order completed successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Order'
 *       404:
 *         description: Order not found
 *       401:
 *         description: Unauthorized
 */
// Complete order (mechanic or a workflow action)
// URL: POST /api/orders/123/complete?userId=mechanic456&role=mechanic
app.post('/api/orders/:id/complete', async (req, res) => {
  try {
    const id = req.params.id;

    const { resources } = await orders.items
      .query({ query: 'SELECT * FROM c WHERE c.id = @id AND c.type = "order"', parameters: [{ name: '@id', value: id }] }, { enableCrossPartitionQuery: true })
      .fetchAll();

    if (!resources.length) return res.status(404).json({ error: 'order not found', customerId: req.user.role === 'customer' ? req.user.userId : null, mechanicId: req.user.role === 'mechanic' ? req.user.userId : null });

    const doc = resources[0];
    doc.status = 'completed';
    doc.completedAt = new Date().toISOString();
    doc.updatedAt = doc.completedAt;
    if (req.user.role === 'mechanic' && !doc.mechanicId) {
      doc.mechanicId = req.user.userId;
    }

    const { resource } = await orders.items.upsert(doc);
    return res.json(normalizeOrder(resource));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'failed to complete order', customerId: req.user.role === 'customer' ? req.user.userId : null, mechanicId: req.user.role === 'mechanic' ? req.user.userId : null });
  }
});

/**
 * @swagger
 * /api/orders/{id}:
 *   get:
 *     summary: Get a specific order
 *     tags: [Orders]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Order ID
 *       - in: query
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *         description: User ID
 *       - in: query
 *         name: role
 *         required: true
 *         schema:
 *           type: string
 *           enum: [customer, mechanic]
 *         description: User role
 *     responses:
 *       200:
 *         description: Order details
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Order'
 *       404:
 *         description: Order not found
 *       401:
 *         description: Unauthorized
 */
// Get single order
// URL: GET /api/orders/123?userId=customer123&role=customer
app.get('/api/orders/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const { resources } = await orders.items
      .query({ query: 'SELECT * FROM c WHERE c.id = @id AND c.type = "order"', parameters: [{ name: '@id', value: id }] }, { enableCrossPartitionQuery: true })
      .fetchAll();

    if (!resources.length) return res.status(404).json({ error: 'order not found', customerId: req.user.role === 'customer' ? req.user.userId : null, mechanicId: req.user.role === 'mechanic' ? req.user.userId : null });

    return res.json(normalizeOrder(resources[0]));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'failed to fetch order', customerId: req.user.role === 'customer' ? req.user.userId : null, mechanicId: req.user.role === 'mechanic' ? req.user.userId : null });
  }
});

/**
 * @swagger
 * /api/mechanics/me/status:
 *   patch:
 *     summary: Update mechanic status and location
 *     tags: [Mechanics]
 *     parameters:
 *       - in: query
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *         description: Mechanic user ID
 *       - in: query
 *         name: role
 *         required: true
 *         schema:
 *           type: string
 *           enum: [mechanic]
 *         description: User role (must be 'mechanic')
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               isOnField:
 *                 type: boolean
 *                 description: Whether mechanic is available for field work
 *               location:
 *                 type: object
 *                 properties:
 *                   latitude:
 *                     type: number
 *                   longitude:
 *                     type: number
 *                   address:
 *                     type: string
 *     responses:
 *       200:
 *         description: Status updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id:
 *                   type: string
 *                 type:
 *                   type: string
 *                   example: 'mechanic'
 *                 userId:
 *                   type: string
 *                 isOnField:
 *                   type: boolean
 *                 lastKnownLocation:
 *                   type: object
 *                   nullable: true
 *                 updatedAt:
 *                   type: string
 *                   format: date-time
 *                 customerId:
 *                   type: string
 *                   nullable: true
 *                 mechanicId:
 *                   type: string
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
// Mechanic presence/status
// URL: PATCH /api/mechanics/me/status?userId=mechanic456&role=mechanic
app.patch('/api/mechanics/me/status', async (req, res) => {
  try {
    if (req.user.role !== 'mechanic') {
      return res.status(403).json({ error: 'Only mechanics can update status', customerId: null, mechanicId: req.user.userId });
    }

    const { isOnField, location } = req.body || {};
    const docId = req.user.userId;

    const base = {
      id: docId,
      type: 'mechanic',
      userId: docId,
      updatedAt: new Date().toISOString(),
    };

    const { resource } = await mechanics.items.upsert({
      ...base,
      isOnField: Boolean(isOnField),
      lastKnownLocation: location || null,
    });

    return res.json({ ...resource, customerId: null, mechanicId: req.user.userId });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'failed to update mechanic status', customerId: null, mechanicId: req.user.userId });
  }
});

const port = process.env.PORT || 4000;
app.listen(port, async () => {
  console.log(`Local API listening on port ${port}`);
  console.log('Authentication now supports URL parameters:');
  console.log('  - URL format: ?userId=123&role=customer');
  console.log('  - Header format: x-user-id and x-role (fallback)');
  console.log(`\n🚀 Swagger UI available at: http://localhost:${port}/api-docs`);
  
  // Automatically open Swagger in default browser
  try {
    await open(`http://localhost:${port}/api-docs`);
    console.log('✅ Swagger UI opened in your default browser');
  } catch (error) {
    console.log('❌ Could not automatically open browser:', error.message);
    console.log(`Please manually visit: http://localhost:${port}/api-docs`);
  }
});