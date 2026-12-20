"""Серверная часть планировщика: чтение данных ESPN и отдача страницы."""
import logging

# warnings go to the server window only when app.py sets up logging; tests and imports stay quiet
logging.getLogger(__name__).addHandler(logging.NullHandler())
