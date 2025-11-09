# FHydroScan Sync API Server

Node.js backend server for cloud synchronization of FHydroScan Android app.

## 🚀 Quick Start

### 1. Install Dependencies

```bash
cd backend-api
npm install
```

### 2. Configure Environment

Create a `.env` file:

```bash
# MySQL Database Configuration
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=your_mysql_password_here
DB_NAME=fhydroscan_cloud
DB_PORT=3306

# Server Configuration
PORT=3000
NODE_ENV=development

# Security (for production)
JWT_SECRET=your_secret_key_here
```

**Important:** Replace `your_mysql_password_here` with your actual MySQL root password!

### 3. Verify MySQL Database

Make sure your MySQL database is running and has all tables created:

```bash
mysql -u root -p
```

```sql
USE fhydroscan_cloud;
SHOW TABLES;
-- Should show 12 tables
```

### 4. Start the Server

**Development mode (with auto-reload):**
```bash
npm run dev
```

**Production mode:**
```bash
npm start
```

You should see:

```
╔═══════════════════════════════════════════════════════╗
║                                                       ║
║   🚀 FHydroScan Sync API Server                      ║
║                                                       ║
║   Server: http://localhost:3000                      ║
║   Status: http://localhost:3000/api/sync/status      ║
║   Environment: development                           ║
║                                                       ║
╚═══════════════════════════════════════════════════════╝
```

### 5. Test the API

**Check server status:**
```bash
curl http://localhost:3000/api/sync/status
```

Expected response:
```json
{
  "success": true,
  "message": "FHydroScan Sync API is running",
  "timestamp": "2025-10-10T..."
}
```

## 📡 API Endpoints

### Authentication & Device Management

#### Register Device
```http
POST /api/auth/register-device
Content-Type: application/json

{
  "deviceId": "uuid-string",
  "deviceName": "Pixel 5",
  "deviceType": "android",
  "userId": "username",
  "appVersion": "1.0.0",
  "osVersion": "12"
}
```

### Sync Operations

#### Push Users (Device → Server)
```http
POST /api/sync/push/users
Content-Type: application/json

[
  {
    "clientId": 123,
    "username": "user1",
    "password": "hashed_password",
    "userType": "CUSTOMER",
    "phoneNumber": "1234567890",
    "fullName": "John Doe",
    "address": "123 Main St",
    "createdAt": "2025-10-10 10:00:00"
  }
]
```

Response:
```json
{
  "success": true,
  "message": "Synced 1 user(s)",
  "serverIds": [
    { "clientId": 123, "serverId": 456 }
  ]
}
```

#### Pull Users (Server → Device)
```http
POST /api/sync/pull/users
Content-Type: application/json

{
  "lastSyncTimestamp": 1696896000000,
  "deviceId": "uuid-string"
}
```

Response:
```json
{
  "success": true,
  "users": [
    {
      "serverId": 456,
      "clientId": 123,
      "username": "user1",
      "password": "hashed_password",
      "userType": "CUSTOMER",
      "phoneNumber": "1234567890",
      "fullName": "John Doe",
      "address": "123 Main St",
      "createdAt": "2025-10-10 10:00:00",
      "lastModified": "2025-10-10 10:30:00",
      "isDeleted": 0
    }
  ]
}
```

### Monitoring

#### Get Sync Statistics
```http
GET /api/sync/stats
```

Response:
```json
{
  "success": true,
  "stats": {
    "activeDevices": 5,
    "totalUsers": 150,
    "pendingSync": 3
  }
}
```

#### Check Server Status
```http
GET /api/sync/status
```

## 🔧 Configuration

### Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `DB_HOST` | MySQL host | localhost |
| `DB_USER` | MySQL username | root |
| `DB_PASSWORD` | MySQL password | (required) |
| `DB_NAME` | Database name | fhydroscan_cloud |
| `DB_PORT` | MySQL port | 3306 |
| `PORT` | API server port | 3000 |
| `NODE_ENV` | Environment | development |

### For Android Emulator

The Android emulator can't access `localhost` directly. Use:

**In `SyncApiClient.kt`:**
```kotlin
private const val API_BASE_URL = "http://10.0.2.2:3000/api"
```

`10.0.2.2` is a special IP that refers to your host machine's localhost from the emulator.

### For Physical Android Device

Your phone and computer must be on the same network. Find your computer's IP:

**Mac:**
```bash
ifconfig | grep "inet " | grep -v 127.0.0.1
```

**Windows:**
```cmd
ipconfig
```

Then update `SyncApiClient.kt`:
```kotlin
private const val API_BASE_URL = "http://192.168.1.XXX:3000/api"
```

Replace `192.168.1.XXX` with your computer's actual IP address.

## 🐛 Troubleshooting

### Can't connect to MySQL
```
❌ Database connection failed: Access denied for user 'root'@'localhost'
```

**Solution:** Check your `.env` file has the correct MySQL password.

### Port 3000 already in use
```
Error: listen EADDRINUSE: address already in use :::3000
```

**Solution:**
- Change PORT in `.env` to another number (e.g., 3001)
- Or kill the process using port 3000:

```bash
# Mac/Linux
lsof -ti:3000 | xargs kill

# Windows
netstat -ano | findstr :3000
taskkill /PID <PID> /F
```

### Android app can't reach server
```
Network error: Failed to connect
```

**Solutions:**
1. Make sure server is running (check terminal)
2. Check firewall isn't blocking port 3000
3. For physical device: ensure phone and computer are on same WiFi
4. For emulator: use `10.0.2.2` instead of `localhost`
5. Test with curl first: `curl http://localhost:3000/api/sync/status`

### No tables found
```
Error: Table 'fhydroscan_cloud.users' doesn't exist
```

**Solution:** Run the MySQL setup scripts from `mysql-setup/` directory:
```bash
cd ../mysql-setup
mysql -u root -p < 13_run_all.sql
```

## 📊 Database Schema

The API expects these tables in MySQL:

- `users` - User accounts
- `orders` - Customer orders
- `order_items` - Order line items
- `inventory` - Inventory management
- `cart_items` - Shopping cart
- `product_prices` - Product pricing
- `daily_summaries` - Sales summaries
- `device_registry` - Registered devices
- `sync_log` - Sync operation logs
- `sync_metadata` - Last sync timestamps
- `conflict_queue` - Unresolved conflicts

All tables include sync columns:
- `server_id` - Server primary key
- `sync_status` - 'pending', 'synced', or 'conflict'
- `last_modified` - Modification timestamp
- `device_id` - Device identifier
- `is_deleted` - Soft delete flag

## 🔒 Security Notes

### For Development
- ✅ CORS is enabled for all origins
- ✅ No authentication required (for testing)
- ✅ MySQL connection pooling

### For Production (TODO)
- ❌ Add JWT authentication
- ❌ Implement rate limiting
- ❌ Use HTTPS only
- ❌ Restrict CORS to specific domains
- ❌ Add input validation & sanitization
- ❌ Implement logging & monitoring
- ❌ Hash passwords with bcrypt
- ❌ Use environment-specific configs

## 📝 Adding More Endpoints

To add sync endpoints for other tables (orders, inventory, etc.), follow this pattern:

```javascript
// Push orders
app.post('/api/sync/push/orders', async (req, res) => {
    // Similar to push/users
    // 1. Validate request
    // 2. Start transaction
    // 3. Insert/update records
    // 4. Return server IDs
});

// Pull orders
app.post('/api/sync/pull/orders', async (req, res) => {
    // Similar to pull/users
    // 1. Get lastSyncTimestamp & deviceId
    // 2. Query records modified since last sync
    // 3. Exclude changes from requesting device
    // 4. Return records
});
```

## 🚀 Deployment

### Option 1: Heroku
```bash
heroku create fhydroscan-api
heroku addons:create cleardb:ignite
heroku config:set DB_HOST=... DB_USER=... DB_PASSWORD=...
git push heroku main
```

### Option 2: DigitalOcean
1. Create Droplet (Ubuntu)
2. Install Node.js & MySQL
3. Clone repo & run `npm install`
4. Use PM2: `pm2 start server.js`
5. Set up nginx reverse proxy

### Option 3: AWS
1. Create EC2 instance
2. Create RDS MySQL database
3. Deploy app with Elastic Beanstalk

## 📞 Support

If the server isn't working:

1. Check MySQL is running: `mysql -u root -p`
2. Check tables exist: `SHOW TABLES;`
3. Check server logs in terminal
4. Test with curl: `curl http://localhost:3000/api/sync/status`
5. Check `.env` file configuration

---

**Server Version:** 1.0.0  
**Node.js Required:** 14+  
**MySQL Required:** 8.0+

