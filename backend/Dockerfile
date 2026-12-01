FROM node:24.16.0-alpine AS build
WORKDIR /workspace/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/apps ./apps
COPY backend/packages ./packages
COPY backend/scripts ./scripts
COPY backend/tsconfig.json backend/eslint.config.mjs ./
COPY database/migrations /workspace/database/migrations
RUN npm run build:api
RUN cp apps/api/*.mjs dist/apps/api/

FROM node:24.16.0-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /workspace/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /workspace/backend/dist ./dist
COPY backend/scripts ./scripts
COPY database/migrations /workspace/database/migrations
EXPOSE 4100
CMD ["node", "dist/apps/api/main.js"]
