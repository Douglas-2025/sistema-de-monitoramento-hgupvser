# Usa uma imagem oficial do Node.js como base. A versão 'alpine' é leve.
FROM node:18-alpine

# Define o diretório de trabalho dentro do contêiner
WORKDIR /app

# Copia os arquivos de definição de pacotes e instala as dependências.
# Fazer isso em um passo separado aproveita o cache do Docker.
COPY package*.json ./
RUN npm install

# Copia o resto dos arquivos da sua aplicação para o diretório de trabalho
COPY . .

# Expõe a porta que sua aplicação usa (a que você definiu no monitor.js)
EXPOSE 4510

# Comando para iniciar a aplicação quando o contêiner rodar
CMD [ "node", "monitor.js" ]
