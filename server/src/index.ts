import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'colyseus';
import { WebSocketTransport } from '@colyseus/ws-transport';

const port = Number(process.env.PORT) || 2567;
const app = express();

app.use(cors({
  origin: process.env.CLIENT_URL || 'http://localhost:5173',
}));
app.use(express.json());

app.get('/', (_req, res) => {
  res.send('Car Battles server is running!');
});

const httpServer = createServer(app);
new Server({
  transport: new WebSocketTransport({ server: httpServer }),
});

httpServer.listen(port, '0.0.0.0', () => {
  console.log(`Car Battles server listening on port ${port}`);
});