// Entry point: creates the app, connects the events and starts it.
const app = new App();
new EventBinder(app).bind();
app.start();
