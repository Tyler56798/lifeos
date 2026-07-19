-- Notes on blood panels (context at draw time), surfaced in marker trend charts.
alter table blood_panels add column if not exists note text;
