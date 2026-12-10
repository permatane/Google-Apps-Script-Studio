# GAS Studio
Responsive Google Apps Script project manager.

## Setup
Enable Apps Script API in Google Cloud and https://script.google.com/home/usersettings. Create a Web application OAuth client with callback `http://localhost:3000/auth/callback`. Copy `.env.example` to `.env`, fill credentials and a random session secret of at least 32 characters. Run `npm install` and `npm start`.

For mobile use an HTTPS reverse proxy and register the public BASE_URL plus `/auth/callback` in Google Cloud. Docker images are built by GitHub Actions. Never commit `.env`. Session storage is in memory; this MVP is for personal use. Backups contain sensitive source code. Google live integration is not yet tested.
