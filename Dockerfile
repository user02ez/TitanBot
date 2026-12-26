# Same Node version as .nvmrc and package.json "engines". Update all three together.
FROM node:24.21.0-alpine@sha256:ebfe2f90462722a7a4de65e91990e97fe0d401c70e0e762c5b53302f905ec1c1

WORKDIR /usr/src/app

ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts

COPY . .

# The app directory stays owned by root so the running bot cannot rewrite its own
# code. Only the log directory is writable by the unprivileged user.
RUN mkdir -p logs && chown node:node logs

USER node

EXPOSE 3000

CMD ["npm", "start"]
