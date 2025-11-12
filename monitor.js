// monitor.js
import fs from 'fs';
import net from 'net';
import dgram from 'dgram';
import chalk from 'chalk';
import express from 'express';
import cron from 'node-cron';
import axios from 'axios';

// ===============================
// Configurações do Telegram
// ===============================
const TELEGRAM_TOKEN = '8578553063:AAFKqNo9FfD-mcMkQ04-KVyeSuYwQHWRejY';
const CHAT_ID = '-1003498277410'; // ID do grupo ou canal

const TELEGRAM_URL = `https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`;

// ===============================
//  Configurações e inicialização
// ===============================
const logfile = './logs/monitor.log';
const app = express();
app.use(express.static('public'));

const services = [
  { name: 'INTRANET', host: '10.80.6.7', ports: [{ port: 3306, proto: 'tcp' }] },
  { name: 'APOLO SAÚDE', host: '10.80.6.12', ports: [{ port: 3306, proto: 'tcp' }] },
  { name: 'SISTEMA SIGH', host: '10.80.6.20', ports: [{ port: 3306, proto: 'tcp' }] },
  { name: 'SISTEMA SISCOFIS', host: '10.80.6.10', ports: [{ port: 3050, proto: 'tcp' }] },
  { name: 'SISTEMA GUACAMOLE', host: '10.80.6.13', ports: [{ port: 8080, proto: 'tcp' }] },
  {name: 'SISTEMA GLPI/OCS', host: '10.80.6.14', ports: [{ port: 80, proto: 'tcp' }]},
  { name: 'SISTEMA RISEB', host: '10.80.6.19', ports: [{ port: 3306, proto: 'tcp' }]},
];

// ===============================
//  Funções auxiliares
// ===============================
function writeLog(msg) {
  const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
  fs.appendFileSync(logfile, `[${timestamp}] ${msg}\n`);
}

function getKey(srv, port, proto) {
  return `${srv.host}:${port}/${proto}`;
}

// ===============================
// Testes de conexão
// ===============================
function checkTCP(host, port, timeout = 2000) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const start = Date.now();

    socket.setTimeout(timeout);
    socket.on('connect', () => {
      const latency = Date.now() - start;
      socket.destroy();
      resolve({ status: true, latency });
    });
    socket.on('error', () => resolve({ status: false, latency: 0 }));
    socket.on('timeout', () => resolve({ status: false, latency: 0 }));
    socket.connect(port, host);
  });
}

function checkUDP(host, port, timeout = 2000) {
  return new Promise((resolve) => {
    const client = dgram.createSocket('udp4');
    const message = Buffer.from('ping');
    const start = Date.now();

    client.send(message, 0, message.length, port, host, (err) => {
      if (err) {
        resolve({ status: false, latency: 0 });
        client.close();
        return;
      }
      const latency = Date.now() - start;
      client.close();
      resolve({ status: true, latency });
    });

    setTimeout(() => resolve({ status: false, latency: 0 }), timeout);
  });
}

// ===============================
//  Envio ao Telegram
// ===============================
async function sendTelegramMessage(message) {
  try {
    await axios.post(TELEGRAM_URL, {
      chat_id: CHAT_ID,
      text: message,
      parse_mode: 'HTML',
    });
    console.log(chalk.yellow(` Telegram: ${message}`));
  } catch (error) {
    console.error(chalk.red('Erro ao enviar mensagem para Telegram:'), error.message);
  }
}

// ===============================
//  Lógica de monitoramento
// ===============================
const statusHistory = {};

async function checkServices() {
  console.clear();
  console.log(chalk.cyan(` Verificação em: ${new Date().toLocaleString()}`));
  console.log('-----------------------------------------------');

  for (const srv of services) {
    for (const { port, proto } of srv.ports) {
      const key = getKey(srv, port, proto);
      const result = proto === 'tcp'
        ? await checkTCP(srv.host, port)
        : await checkUDP(srv.host, port);

      const statusText = result.status
        ? chalk.green('Online')
        : chalk.red('Offline');

      console.log(`${srv.name} (${srv.host}:${port}/${proto}) → ${statusText} (${result.latency} ms)`);
      writeLog(`${srv.name} | ${srv.host}:${port}/${proto} | ${statusText} | ${result.latency}ms`);

      const lastStatus = statusHistory[key]?.status;
      const lastDownTime = statusHistory[key]?.downSince || 0;
      const lastAlert = statusHistory[key]?.lastAlert || 0;

      if (result.status) {
        // Voltou ONLINE
        if (lastStatus === false) {
          await sendTelegramMessage(`🚀<b>${srv.name}</b> (${srv.host}:${port}/${proto}) voltou <b>ONLINE</b>`);
        }
        statusHistory[key] = { status: true, downSince: null, lastAlert: null };
      } else {
        // Está OFFLINE
        if (lastStatus !== false) {
          await sendTelegramMessage(`🚨 <b>${srv.name}</b> (${srv.host}:${port}/${proto}) ficou <b>OFFLINE</b>`);
          statusHistory[key] = { status: false, downSince: Date.now(), lastAlert: Date.now() };
        } else {
          // Continua OFFLINE
          const offlineTime = Date.now() - lastDownTime;
          if (offlineTime >= 10 * 60 * 1000) {
            // Após 10 minutos, envia lembrete a cada 30 minutos
            if (Date.now() - lastAlert >= 30 * 60 * 1000) {
              await sendTelegramMessage(
                ` <b>${srv.name}</b> (${srv.host}:${port}/${proto}) continua <b>OFFLINE</b> há ${Math.round(offlineTime / 60000)} minutos.`
              );
              statusHistory[key].lastAlert = Date.now();
            }
          }
        }
      }
    }
  }
}

// ===============================
//  Agendamento e servidor
// ===============================
cron.schedule('* * * * *', checkServices); // roda a cada 1 minuto

app.get('/api/status', async (req, res) => {
  const results = [];
  for (const srv of services) {
    const srvResults = [];
    for (const { port, proto } of srv.ports) {
      const result = proto === 'tcp'
        ? await checkTCP(srv.host, port)
        : await checkUDP(srv.host, port);
      srvResults.push({ port, proto, ...result });
    }
    results.push({ ...srv, results: srvResults });
  }
  res.json(results);
});

// Sintaxe: app.listen(PORTA, IP_ESPECÍFICO, ...)

app.listen(4510, '10.80.6.7', () => {
  console.log(chalk.yellow(' Servidor web em http://10.80.6.7:4510'));
  checkServices();
});

