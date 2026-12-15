FROM node:22-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    TZ=America/Bogota \
    BIOTIME_API_URL=https://apiconsulta.grupo-santacruz.com/biotime \
    BIOTIME_API_TOKEN_FILE=/run/secrets/biotime_api_token \
    USUARIOS_FILE=/run/secrets/usuarios.json

WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=node:node server.js biotime.js usuarios.js crear-usuario.js ./
COPY --chown=node:node public/ ./public/
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:3000/api/estado',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
CMD ["node", "server.js"]
