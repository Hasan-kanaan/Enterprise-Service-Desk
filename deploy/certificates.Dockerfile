FROM alpine:3.22
RUN apk add --no-cache openssl
COPY --chmod=755 deploy/certificates/make.sh /usr/local/bin/make-certificates
CMD ["make-certificates"]
