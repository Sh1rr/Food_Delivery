FROM nginx:stable-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html visit.html /usr/share/nginx/html/
COPY assets/ /usr/share/nginx/html/assets/
