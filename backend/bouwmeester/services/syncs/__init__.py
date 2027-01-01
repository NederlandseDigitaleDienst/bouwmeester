"""Syncs with outside sources: one way to run, one place to add a source.

- ``base``      what a source is and what a run gives back
- ``registry``  every source, in the order in which they run
- ``runner``    fetch, check, apply, record; the only code that commits
- ``schedule``  what is due, and the loop of the worker
- ``http``      fetching with retries
"""
