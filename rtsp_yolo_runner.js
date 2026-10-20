import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const source = args[0] || 'rtsp://localhost:8554/stream';
const cameraId = Number(args[1] || 1);
const webhook = args[2] || 'http://localhost:3000/api/detections/webhook';

const runner = spawn('python', ['ai_engine/main.py', '--source', source, '--camera_id', String(cameraId), '--webhook', webhook], {
  cwd: process.cwd(),
  stdio: 'inherit',
  env: {
    ...process.env,
    PYTHONUNBUFFERED: '1',
  },
});

runner.on('exit', (code, signal) => {
  if (signal) {
    console.log(`Monitoring runner stopped by signal ${signal}`);
    return;
  }
  console.log(`Monitoring runner exited with code ${code}`);
});
