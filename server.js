/**
 * FHydroScan Cloud Sync API Server
 * 
 * This Express.js server handles cloud synchronization for the FHydroScan Android app.
 * It provides endpoints for push/pull sync operations and device management.
 */

const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const bodyParser = require('body-parser');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// MySQL Connection Pool
const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'fhydroscan_cloud',
    port: process.env.DB_PORT || 3306,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

// Test database connection and initialize inventory
pool.getConnection()
    .then(async connection => {
        console.log('✅ Connected to MySQL database');
        
        // Initialize inventory items if not already present
        try {
            const inventoryItems = [
                ['slim_gallon', 'Slim Gallon', 'Gallon'],
                ['round_gallon', 'Round Gallon', 'Gallon'],
                ['small_cap_seal', 'Small Cap Seal', 'Seal'],
                ['big_cap_seal', 'Big Cap Seal', 'Seal'],
                ['faucet_seal', 'Faucet Seal', 'Seal'],
                ['umbrella_seal', 'Umbrella Seal', 'Seal'],
                ['small_cap_cover', 'Small Cap Cover', 'Cap Cover'],
                ['big_cap_cover', 'Big Cap Cover', 'Cap Cover'],
                ['full_round_cover', 'Full Round Cover', 'Cap Cover'],
                ['non_leak_cover', 'Non Leak Cover', 'Cap Cover']
            ];
            
            for (const [itemKey, itemName, category] of inventoryItems) {
                await connection.execute(
                    `INSERT INTO inventory (item_key, item_name, category, quantity, last_updated, sync_status)
                     VALUES (?, ?, ?, 0, NOW(), 'synced')
                     ON DUPLICATE KEY UPDATE 
                     item_name = VALUES(item_name),
                     category = VALUES(category)`,
                    [itemKey, itemName, category]
                );
            }
            console.log('✅ Inventory items initialized');
        } catch (err) {
            console.log('⚠️  Inventory initialization:', err.message);
        }
        
        connection.release();
    })
    .catch(err => {
        console.error('❌ Database connection failed:', err.message);
    });

// ============================================================================
// ROUTES
// ============================================================================

// Health check endpoint
app.get('/api/sync/status', (req, res) => {
    res.json({
        success: true,
        message: 'FHydroScan Sync API is running',
        timestamp: new Date().toISOString()
    });
});

// Device registration
app.post('/api/auth/register-device', async (req, res) => {
    try {
        const { deviceId, deviceName, deviceType, userId, appVersion, osVersion } = req.body;
        
        if (!deviceId || !userId) {
            return res.status(400).json({
                success: false,
                message: 'deviceId and userId are required'
            });
        }
        
        const [result] = await pool.execute(
            `INSERT INTO device_registry 
            (device_id, device_name, device_type, user_id, app_version, os_version, last_seen, registered_at)
            VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW())
            ON DUPLICATE KEY UPDATE 
            device_name = VALUES(device_name),
            user_id = VALUES(user_id),
            app_version = VALUES(app_version),
            os_version = VALUES(os_version),
            last_seen = NOW(),
            is_active = TRUE`,
            [deviceId, deviceName, deviceType, userId, appVersion, osVersion]
        );
        
        console.log(`📱 Device registered: ${deviceId} for user ${userId}`);
        
        res.status(201).json({
            success: true,
            message: 'Device registered successfully'
        });
        
    } catch (error) {
        console.error('Device registration error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to register device'
        });
    }
});

// Push users from device to server
app.post('/api/sync/push/users', async (req, res) => {
    try {
        const users = req.body;
        
        if (!Array.isArray(users) || users.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Invalid request: expected array of users'
            });
        }
        
        const serverIds = [];
        const connection = await pool.getConnection();
        
        try {
            await connection.beginTransaction();
            
            for (const user of users) {
                const { clientId, username, password, userType, phoneNumber, fullName, address, createdAt } = user;
                
                // Convert undefined to null for MySQL compatibility
                const safePhoneNumber = phoneNumber === undefined ? null : phoneNumber;
                const safeFullName = fullName === undefined ? null : fullName;
                const safeAddress = address === undefined ? null : address;
                
                // Check if user already has a server_id (update) or is new (insert)
                const [existing] = await connection.execute(
                    'SELECT server_id FROM users WHERE username = ? AND is_deleted = 0',
                    [username]
                );
                
                let serverId;
                
                if (existing.length > 0) {
                    // Update existing user
                    serverId = existing[0].server_id;
                    await connection.execute(
                        `UPDATE users SET 
                        password = ?,
                        user_type = ?,
                        phone_number = ?,
                        full_name = ?,
                        address = ?,
                        last_modified = NOW(),
                        sync_status = 'synced'
                        WHERE server_id = ?`,
                        [password, userType, safePhoneNumber, safeFullName, safeAddress, serverId]
                    );
                    console.log(`📝 Updated user: ${username} (server_id: ${serverId})`);
                } else {
                    // Insert new user
                    const [result] = await connection.execute(
                        `INSERT INTO users 
                        (client_id, username, password, user_type, phone_number, full_name, address, created_at, last_modified, sync_status, is_deleted)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), 'synced', 0)`,
                        [clientId, username, password, userType, safePhoneNumber, safeFullName, safeAddress, createdAt]
                    );
                    serverId = result.insertId;
                    console.log(`✨ Created new user: ${username} (server_id: ${serverId})`);
                }
                
                serverIds.push({ clientId, serverId });
            }
            
            await connection.commit();
            
            res.json({
                success: true,
                message: `Synced ${users.length} user(s)`,
                serverIds
            });
            
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
        
    } catch (error) {
        console.error('Push users error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to push users'
        });
    }
});

// Pull users from server to device
app.post('/api/sync/pull/users', async (req, res) => {
    try {
        const { lastSyncTimestamp, deviceId } = req.body;
        
        if (!deviceId) {
            return res.status(400).json({
                success: false,
                message: 'deviceId is required'
            });
        }
        
        // Convert timestamp to MySQL datetime format
        const lastSyncDate = lastSyncTimestamp > 0 
            ? new Date(lastSyncTimestamp).toISOString().slice(0, 19).replace('T', ' ')
            : '1970-01-01 00:00:00';
        
        // Get users modified since last sync (excluding changes from this device)
        const [users] = await pool.execute(
            `SELECT server_id, client_id, username, password, user_type, phone_number, full_name, address, created_at, last_modified, is_deleted
            FROM users
            WHERE last_modified > ? AND (device_id != ? OR device_id IS NULL)
            ORDER BY last_modified ASC
            LIMIT 1000`,
            [lastSyncDate, deviceId]
        );
        
        // Convert to Android-friendly format
        const formattedUsers = users.map(user => ({
            serverId: user.server_id,
            clientId: user.client_id,
            username: user.username,
            password: user.password,
            userType: user.user_type,
            phoneNumber: user.phone_number,
            fullName: user.full_name,
            address: user.address,
            createdAt: user.created_at,
            lastModified: user.last_modified,
            isDeleted: user.is_deleted
        }));
        
        console.log(`📥 Pulled ${formattedUsers.length} user(s) for device ${deviceId}`);
        
        res.json({
            success: true,
            users: formattedUsers
        });
        
    } catch (error) {
        console.error('Pull users error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to pull users'
        });
    }
});

// Pull orders from server
app.post('/api/sync/pull/orders', async (req, res) => {
    try {
        const { lastSyncTimestamp, deviceId } = req.body;
        
        if (!deviceId) {
            return res.status(400).json({
                success: false,
                message: 'deviceId is required'
            });
        }
        
        console.log(`📥 Pull orders request from device ${deviceId}, timestamp: ${lastSyncTimestamp}`);
        
        // Simple query to get all orders (for testing)
        const [orders] = await pool.execute(
            `SELECT server_id, client_id, user_id, order_number, order_date, status, payment_status, total_amount, total_items, is_advance_order, pickup_date, delivery_date, actual_delivery_date, is_from_customer_interface, progress_stage, sync_status, last_modified, is_deleted
            FROM orders
            WHERE is_deleted = 0
            ORDER BY last_modified ASC`
        );
        
        console.log(`📥 Found ${orders.length} orders in database`);
        
        // Get order items for each order
        const ordersWithItems = [];
        for (const order of orders) {
            const [items] = await pool.execute(
                `SELECT server_id, client_id, server_order_id, product_name, water_type, uom, quantity, amount, customer_name, customer_address
                FROM order_items
                WHERE server_order_id = ?`,
                [order.server_id]
            );
            
            ordersWithItems.push({
                ...order,
                items: items
            });
        }
        
        // Format orders for client
        const formattedOrders = ordersWithItems.map(order => ({
            serverId: order.server_id,
            clientId: order.client_id,
            userId: order.user_id,
            orderNumber: order.order_number,
            orderDate: order.order_date,
            status: order.status,
            paymentStatus: order.payment_status,
            totalAmount: order.total_amount,
            totalItems: order.total_items,
            isAdvanceOrder: order.is_advance_order,
            pickupDate: order.pickup_date,
            deliveryDate: order.delivery_date,
            actualDeliveryDate: order.actual_delivery_date,
            isFromCustomerInterface: order.is_from_customer_interface,
            progressStage: order.progress_stage,
            isPickedUp: false, // Default value
            syncStatus: order.sync_status,
            lastModified: order.last_modified,
            isDeleted: order.is_deleted,
            items: order.items.map(item => ({
                itemId: item.server_id,
                orderId: item.server_order_id,
                productName: item.product_name,
                waterType: item.water_type,
                uom: item.uom,
                quantity: item.quantity,
                price: item.amount,  // MySQL stores as 'amount', send back as 'price' for app compatibility
                customerName: item.customer_name,
                customerAddress: item.customer_address
            }))
        }));
        
        console.log(`📥 Returning ${formattedOrders.length} order(s) to device ${deviceId}`);
        
        res.json({
            success: true,
            orders: formattedOrders
        });
        
    } catch (error) {
        console.error('Pull orders error:', error);
        console.error('Error details:', error.message);
        res.status(500).json({
            success: false,
            message: 'Failed to pull orders',
            error: error.message
        });
    }
});

// Get sync statistics
app.get('/api/sync/stats', async (req, res) => {
    try {
        const [devices] = await pool.execute('SELECT COUNT(*) as count FROM device_registry WHERE is_active = TRUE');
        const [users] = await pool.execute('SELECT COUNT(*) as count FROM users WHERE is_deleted = 0');
        const [pendingSync] = await pool.execute('SELECT COUNT(*) as count FROM users WHERE sync_status = "pending"');
        
        res.json({
            success: true,
            stats: {
                activeDevices: devices[0].count,
                totalUsers: users[0].count,
                pendingSync: pendingSync[0].count
            }
        });
        
    } catch (error) {
        console.error('Stats error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get statistics'
        });
    }
});

// ============================================================================
// ORDERS SYNC ENDPOINTS
// ============================================================================

const normalizeDateTime = (value) => {
    if (!value && value !== 0) {
        return null;
    }

    if (value instanceof Date) {
        return formatAsMySqlDateTime(value);
    }

    if (typeof value === 'number') {
        return formatAsMySqlDateTime(new Date(value));
    }

    const stringValue = value.toString().trim();
    if (!stringValue) {
        return null;
    }

    // Already in ISO-like format
    const isoMatch = stringValue.match(/^(\d{4})-(\d{2})-(\d{2})([T\s](\d{2}):(\d{2})(:(\d{2}))?)?$/);
    if (isoMatch) {
        const hasTime = !!isoMatch[4];
        return hasTime
            ? stringValue.replace('T', ' ').slice(0, 19)
            : `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]} 00:00:00`;
    }

    // Parse MM-DD-YYYY or MM/DD/YYYY
    const mmddyyyy = stringValue.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
    if (mmddyyyy) {
        const [, mm, dd, yyyy] = mmddyyyy;
        return `${yyyy}-${mm}-${dd} 00:00:00`;
    }

    const parsed = new Date(stringValue);
    if (!Number.isNaN(parsed.getTime())) {
        return formatAsMySqlDateTime(parsed);
    }

    console.warn(`⚠️  Unable to normalize date value "${value}", storing as NULL`);
    return null;
};

const formatAsMySqlDateTime = (date) => {
    const pad = (num) => String(num).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

// Push orders from device to server
app.post('/api/sync/push/orders', async (req, res) => {
    try {
        const orders = req.body;
        
        if (!Array.isArray(orders) || orders.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Invalid request: expected array of orders'
            });
        }
        
        const serverIds = [];
        const connection = await pool.getConnection();
        
        try {
            await connection.beginTransaction();
            
            for (const order of orders) {
                const { clientId, userId, orderNumber, orderDate, status, paymentStatus, totalAmount, totalItems, 
                        isAdvanceOrder, pickupDate, deliveryDate, actualDeliveryDate, 
                        isFromCustomerInterface, progressStage, isDeleted, items, deviceId } = order;
                
                // Handle undefined values by converting to null
                const safeClientId = clientId || null;
                const safeUserId = userId || null;
                const safeOrderNumber = orderNumber || null;
                const safeOrderDate = normalizeDateTime(orderDate);
                const safeStatus = status || null;
                const safePaymentStatus = paymentStatus || "UNPAID";
                const safeTotalAmount = totalAmount || 0;
                const safeTotalItems = totalItems || 0;
                const safeIsAdvanceOrder = isAdvanceOrder || false;
                const safePickupDate = normalizeDateTime(pickupDate);
                const safeDeliveryDate = normalizeDateTime(deliveryDate);
                const safeActualDeliveryDate = normalizeDateTime(actualDeliveryDate);
                const safeIsFromCustomerInterface = isFromCustomerInterface || false;
                const safeProgressStage = progressStage || null;
                const safeIsDeleted = isDeleted || false;
                const safeDeviceId = deviceId || null;
                
                // Check if order already exists
                const [existing] = await connection.execute(
                    'SELECT server_id FROM orders WHERE order_number = ? AND is_deleted = 0',
                    [safeOrderNumber]
                );
                
                let serverId;
                
                if (existing.length > 0) {
                    // Update existing order
                    serverId = existing[0].server_id;
                    await connection.execute(
                        `UPDATE orders SET 
                        status = ?,
                        payment_status = ?,
                        total_amount = ?,
                        total_items = ?,
                        actual_delivery_date = ?,
                        progress_stage = ?,
                        is_deleted = ?,
                        last_modified = NOW(),
                        device_id = ?,
                        sync_status = 'synced'
                        WHERE server_id = ?`,
                        [safeStatus, safePaymentStatus, safeTotalAmount, safeTotalItems, safeActualDeliveryDate, safeProgressStage, safeIsDeleted, safeDeviceId, serverId]
                    );
                    
                    // Update order items if provided
                    if (items && Array.isArray(items) && items.length > 0) {
                        // Delete existing items and re-insert (simpler than updating)
                        await connection.execute(
                            'DELETE FROM order_items WHERE server_order_id = ?',
                            [serverId]
                        );
                        
                        // Insert updated items
                        for (const item of items) {
                            const safeProductName = item.productName || null;
                            const safeWaterType = item.waterType || null;
                            const safeUom = item.uom || null;
                            const safeQuantity = item.quantity || 0;
                            const safeAmount = item.price || 0;  // App sends 'price', we store as 'amount'
                            const safeCustomerName = item.customerName || null;
                            const safeCustomerAddress = item.customerAddress || null;
                            
                            await connection.execute(
                                `INSERT INTO order_items 
                                (server_order_id, product_name, water_type, uom, quantity, amount, 
                                 customer_name, customer_address, device_id, sync_status)
                                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')`,
                                [serverId, safeProductName, safeWaterType, safeUom, safeQuantity, 
                                 safeAmount, safeCustomerName, safeCustomerAddress, safeDeviceId]
                            );
                        }
                    }
                    
                    console.log(`📦 Updated order: ${safeOrderNumber} - Status: ${safeStatus}, Payment: ${safePaymentStatus}, Deleted: ${safeIsDeleted}`);
                } else {
                    // Insert new order
                    const [result] = await connection.execute(
                        `INSERT INTO orders 
                        (client_id, user_id, order_number, order_date, status, payment_status, total_amount, total_items,
                         is_advance_order, pickup_date, delivery_date, actual_delivery_date, is_from_customer_interface,
                         progress_stage, device_id, sync_status)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')`,
                        [safeClientId, safeUserId, safeOrderNumber, safeOrderDate, safeStatus, safePaymentStatus, safeTotalAmount, safeTotalItems,
                         safeIsAdvanceOrder, safePickupDate, safeDeliveryDate, safeActualDeliveryDate, safeIsFromCustomerInterface, safeProgressStage, safeDeviceId]
                    );
                    serverId = result.insertId;
                    
                    // Insert order items
                    if (items && Array.isArray(items)) {
                        for (const item of items) {
                            const safeProductName = item.productName || null;
                            const safeWaterType = item.waterType || null;
                            const safeUom = item.uom || null;
                            const safeQuantity = item.quantity || 0;
                            const safeAmount = item.price || 0;  // App sends 'price', we store as 'amount'
                            const safeCustomerName = item.customerName || null;
                            const safeCustomerAddress = item.customerAddress || null;
                            
                            console.log(`💰 Inserting item: ${safeProductName} - Amount received: ${item.price} → Safe amount: ${safeAmount}`);
                            
                            await connection.execute(
                                `INSERT INTO order_items 
                                (server_order_id, product_name, water_type, uom, quantity, amount, 
                                 customer_name, customer_address, device_id, sync_status)
                                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')`,
                                [serverId, safeProductName, safeWaterType, safeUom, safeQuantity, 
                                 safeAmount, safeCustomerName, safeCustomerAddress, safeDeviceId]
                            );
                        }
                    }
                    
                    console.log(`📦 Created new order: ${safeOrderNumber} with ${items?.length || 0} items`);
                }
                
                serverIds.push({ clientId, serverId });
            }
            
            await connection.commit();
            
            res.json({
                success: true,
                message: `Pushed ${orders.length} order(s)`,
                serverIds
            });
            
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
        
    } catch (error) {
        console.error('Orders push error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to push orders',
            error: error.message
        });
    }
});

// ============================================================================
// INVENTORY SYNC ENDPOINTS
// ============================================================================

// Push inventory from device to server
app.post('/api/sync/push/inventory', async (req, res) => {
    try {
        console.log('📦 Received inventory push request');
        const inventoryItems = req.body;
        console.log(`📦 Inventory items count: ${Array.isArray(inventoryItems) ? inventoryItems.length : 'not an array'}`);
        
        if (!Array.isArray(inventoryItems) || inventoryItems.length === 0) {
            console.log('❌ Invalid inventory request');
            return res.status(400).json({
                success: false,
                message: 'Invalid request: expected array of inventory items'
            });
        }
        
        // Log each item
        inventoryItems.forEach((item, index) => {
            console.log(`  Item ${index + 1}: ${item.itemKey} = ${item.quantity}`);
        });
        
        const serverIds = [];
        const connection = await pool.getConnection();
        
        try {
            await connection.beginTransaction();
            
            for (const item of inventoryItems) {
                const { clientId, itemKey, itemName, category, quantity, lastUpdated, deviceId } = item;
                
                // Convert timestamp to MySQL datetime format
                const lastUpdatedDate = lastUpdated 
                    ? new Date(parseInt(lastUpdated)).toISOString().slice(0, 19).replace('T', ' ')
                    : new Date().toISOString().slice(0, 19).replace('T', ' ');
                
                // Check if item exists
                const [existing] = await connection.execute(
                    'SELECT server_id FROM inventory WHERE item_key = ? AND is_deleted = 0',
                    [itemKey]
                );
                
                let serverId;
                
                if (existing.length > 0) {
                    // Update existing item
                    serverId = existing[0].server_id;
                    await connection.execute(
                        `UPDATE inventory SET 
                        item_name = ?,
                        category = ?,
                        quantity = ?,
                        last_updated = ?,
                        last_modified = NOW(),
                        device_id = ?,
                        sync_status = 'synced',
                        version_number = version_number + 1
                        WHERE server_id = ?`,
                        [itemName, category, quantity, lastUpdatedDate, deviceId, serverId]
                    );
                    console.log(`📦 Updated inventory item: ${itemKey} (${itemName}) quantity: ${quantity}`);
                } else {
                    // Insert new item
                    const [result] = await connection.execute(
                        `INSERT INTO inventory 
                        (client_id, item_key, item_name, category, quantity, last_updated, device_id, sync_status)
                        VALUES (?, ?, ?, ?, ?, ?, ?, 'synced')`,
                        [clientId, itemKey, itemName, category, quantity, lastUpdatedDate, deviceId]
                    );
                    serverId = result.insertId;
                    console.log(`📦 Created new inventory item: ${itemKey}`);
                }
                
                serverIds.push({ clientId, serverId });
            }
            
            await connection.commit();
            
            res.json({
                success: true,
                message: `Pushed ${inventoryItems.length} inventory item(s)`,
                serverIds
            });
            
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
        
    } catch (error) {
        console.error('❌ Inventory push error:', error);
        console.error('Error stack:', error.stack);
        res.status(500).json({
            success: false,
            message: 'Failed to push inventory items',
            error: error.message
        });
    }
});

// Pull inventory changes from server to device
app.post('/api/sync/pull/inventory', async (req, res) => {
    try {
        const { lastSyncTimestamp, deviceId } = req.body;
        
        const [items] = await pool.execute(
            `SELECT 
                server_id as serverId,
                client_id as clientId,
                item_key as itemKey,
                item_name as itemName,
                category,
                quantity,
                last_updated as lastUpdated,
                last_modified as lastModified,
                device_id as deviceId,
                is_deleted as isDeleted
            FROM inventory
            WHERE last_modified > FROM_UNIXTIME(? / 1000)
                AND (device_id != ? OR device_id IS NULL)
            ORDER BY last_modified ASC`,
            [lastSyncTimestamp, deviceId]
        );
        
        console.log(`📦 Pulled ${items.length} inventory item(s) for device ${deviceId}`);
        
        res.json({
            success: true,
            items
        });
        
    } catch (error) {
        console.error('Inventory pull error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to pull inventory items'
        });
    }
});

// ============================================================================
// DAILY SUMMARIES SYNC ENDPOINTS - DEPRECATED
// ============================================================================
// These endpoints are no longer used.
// Daily summaries are now calculated on-the-fly from the orders table.
// This provides a single source of truth and eliminates sync issues.
// ============================================================================

/*
// Push daily summaries from device to server
app.post('/api/sync/push/summaries', async (req, res) => {
    try {
        const summaries = req.body;
        
        if (!Array.isArray(summaries) || summaries.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Invalid request: expected array of summaries'
            });
        }
        
        const serverIds = [];
        const connection = await pool.getConnection();
        
        try {
            await connection.beginTransaction();
            
            for (const summary of summaries) {
                const { clientId, userId, summaryDate, displayDate, totalUom, totalSales, totalOrders, deviceId } = summary;
                
                // Check if summary exists for this user and date
                const [existing] = await connection.execute(
                    'SELECT server_id FROM daily_summaries WHERE user_id = ? AND summary_date = ? AND is_deleted = 0',
                    [userId, summaryDate]
                );
                
                let serverId;
                
                if (existing.length > 0) {
                    // Update existing summary
                    serverId = existing[0].server_id;
                    await connection.execute(
                        `UPDATE daily_summaries SET 
                        display_date = ?,
                        total_uom = ?,
                        total_sales = ?,
                        total_orders = ?,
                        last_modified = NOW(),
                        device_id = ?,
                        sync_status = 'synced'
                        WHERE server_id = ?`,
                        [displayDate, totalUom, totalSales, totalOrders, deviceId, serverId]
                    );
                    console.log(`📊 Updated daily summary: ${userId} - ${summaryDate}`);
                } else {
                    // Insert new summary
                    const [result] = await connection.execute(
                        `INSERT INTO daily_summaries 
                        (client_id, user_id, summary_date, display_date, total_uom, total_sales, total_orders, device_id, sync_status)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'synced')`,
                        [clientId, userId, summaryDate, displayDate, totalUom, totalSales, totalOrders, deviceId]
                    );
                    serverId = result.insertId;
                    console.log(`📊 Created new daily summary: ${userId} - ${summaryDate}`);
                }
                
                serverIds.push({ clientId, serverId });
            }
            
            await connection.commit();
            
            res.json({
                success: true,
                message: `Pushed ${summaries.length} daily summar${summaries.length > 1 ? 'ies' : 'y'}`,
                serverIds
            });
            
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
        
    } catch (error) {
        console.error('Daily summaries push error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to push daily summaries'
        });
    }
});

// Pull daily summaries from server to device
app.post('/api/sync/pull/summaries', async (req, res) => {
    try {
        const { lastSyncTimestamp, deviceId, userId } = req.body;
        
        const [summaries] = await pool.execute(
            `SELECT 
                server_id as serverId,
                client_id as clientId,
                user_id as userId,
                summary_date as summaryDate,
                display_date as displayDate,
                total_uom as totalUom,
                total_sales as totalSales,
                total_orders as totalOrders,
                last_modified as lastModified,
                device_id as deviceId,
                is_deleted as isDeleted
            FROM daily_summaries
            WHERE last_modified > FROM_UNIXTIME(? / 1000)
                AND (device_id != ? OR device_id IS NULL)
                AND (user_id = ? OR ? = 'all')
            ORDER BY last_modified ASC`,
            [lastSyncTimestamp, deviceId, userId, userId]
        );
        
        console.log(`📊 Pulled ${summaries.length} daily summar${summaries.length !== 1 ? 'ies' : 'y'} for device ${deviceId}`);
        
        res.json({
            success: true,
            summaries
        });
        
    } catch (error) {
        console.error('Daily summaries pull error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to pull daily summaries'
        });
    }
});
*/

// ============================================================================
// ERROR HANDLING
// ============================================================================

// 404 handler
app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: 'Endpoint not found'
    });
});

// Global error handler
app.use((err, req, res, next) => {
    console.error('Unhandled error:', err);
    res.status(500).json({
        success: false,
        message: 'Internal server error'
    });
});

// ============================================================================
// START SERVER
// ============================================================================

app.listen(PORT, () => {
    console.log(`
╔═══════════════════════════════════════════════════════╗
║                                                       ║
║   🚀 FHydroScan Sync API Server                      ║
║                                                       ║
║   Server: http://localhost:${PORT}                      ║
║   Status: http://localhost:${PORT}/api/sync/status      ║
║   Environment: ${process.env.NODE_ENV || 'development'}                           ║
║                                                       ║
╚═══════════════════════════════════════════════════════╝
    `);
});

// Graceful shutdown
process.on('SIGTERM', async () => {
    console.log('SIGTERM received, closing server...');
    await pool.end();
    process.exit(0);
});

process.on('SIGINT', async () => {
    console.log('\nSIGINT received, closing server...');
    await pool.end();
    process.exit(0);
});

