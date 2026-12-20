import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { initDatabase } from './server/db.ts';
import adminRoutes from './server/routes/admin.ts';
import authRoutes from './server/routes/auth.ts';
import earnRoutes from './server/routes/earn.ts';
import socialRoutes from './server/routes/social.ts';
import walletRoutes from './server/routes/wallet.ts';
import { ensureUploadDirs, resolveSafeFilePath, UPLOAD_ROOT } from './server/security.ts';

async function startServer(): Promise<void> {
  initDatabase();
  ensureUploadDirs();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  // Safe static serving for user uploads with strict path confinement
  app.get('/uploads/:folder/:filename', (req, res) => {
    const allowedFolders = new Set(['posts', 'stories', 'proofs', 'avatars']);
    const folder = req.params.folder;
    const filename = path.basename(req.params.filename);
    if (!allowedFolders.has(folder)) {
      res.status(404).end();
      return;
    }
    const safePath = resolveSafeFilePath(UPLOAD_ROOT, path.join(folder, filename));
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(safePath);
  });

  // API health check
  app.get('/api/health', (_req, res) => {
    res.json({ success: true, service: 'MiniSocial', timestamp: new Date().toISOString() });
  });

  // Mount REST API routers
  app.use('/api', authRoutes);
  app.use('/api', socialRoutes);
  app.use('/api', earnRoutes);
  app.use('/api', walletRoutes);
  app.use('/api/admin', adminRoutes);

  // Multer & API error handler
  app.use('/api', (err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (err.message?.includes('File too large')) {
      res.status(413).json({ success: false, message: 'Uploaded file exceeds the allowed size limit.' });
      return;
    }
    if (err.message?.includes('Unsupported file type')) {
      res.status(400).json({ success: false, message: err.message });
      return;
    }
    console.error('[API Error]', err.message);
    res.status(500).json({ success: false, message: 'An unexpected server error occurred.' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });

    // Prevent @vite/client from opening a failing HMR WebSocket in disabled-HMR preview environments
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const code = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled in preview */'
          )
          .replace(
            'setupForwardConsoleHandler(transport, forwardConsole);',
            '/* console forwarding disabled in preview */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          )
          .replace(
            'else throw new SendBeforeConnectError("invoke was called before connect");',
            'else return;'
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(code);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`MiniSocial server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MiniSocial server:', err);
  process.exit(1);
});
