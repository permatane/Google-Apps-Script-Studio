# GAS Studio
Responsive Google Apps Script project manager.

Enable Apps Script API in Google Cloud and https://script.google.com/home/usersettings. Create a Web OAuth client with callback `http://localhost:3000/auth/callback`. Copy `.env.example` to `.env`, fill credentials and a random session secret of at least 32 characters. Run `npm install` and `npm start`. For mobile use HTTPS reverse proxy and register public BASE_URL plus `/auth/callback`. Backups contain source; protect them. Sessions are memory-only; personal-use MVP. Google live integration has not been tested.
