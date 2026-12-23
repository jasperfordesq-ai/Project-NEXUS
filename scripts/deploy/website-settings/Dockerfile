# =============================================================================
# Project NEXUS - put this server's own settings into the website GitHub built
# =============================================================================
#
# Runs on the server, through compose.prebuilt.bluegreen.yml, straight after the
# website is downloaded. It takes a second or two and almost no memory: nothing
# is compiled. The result is the same image a build on the server would give.
#
# The ARG list repeats the one in react-frontend/Dockerfile.bluegreen, because a
# setting that is not declared here cannot be filled in. The two are compared by
# scripts/test/test-website-settings-fill.sh.

ARG NEXUS_PREBUILT_FRONTEND
FROM ${NEXUS_PREBUILT_FRONTEND}

ARG VITE_API_BASE
ARG VITE_GOOGLE_MAPS_API_KEY
ARG VITE_GOOGLE_MAPS_MAP_ID
ARG VITE_SENTRY_DSN
ARG VITE_SENTRY_ENVIRONMENT
ARG VITE_SENTRY_TRACES_SAMPLE_RATE
ARG VITE_PUSHER_KEY
ARG VITE_PUSHER_CLUSTER
ARG VITE_GIPHY_API_KEY
ARG VITE_STRIPE_PUBLISHABLE_KEY
ARG VITE_TURNSTILE_SITE_KEY
ARG VITE_ACCESSIBLE_FRONTEND_BASE_URL
ARG VITE_PLATFORM_APP_URL
ARG BUILD_COMMIT

COPY fill-settings.sh /usr/local/bin/nexus-fill-settings
RUN sh /usr/local/bin/nexus-fill-settings /usr/share/nginx/html
