"""Server side of the planner: reads ESPN data and serves the page."""
import logging

# warnings go to the server window only when app.py sets up logging; tests and imports stay quiet
logging.getLogger(__name__).addHandler(logging.NullHandler())
