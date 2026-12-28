export function printOptions(f, printer, sumatraPdfPath) {
  const orientation = f.orient === 'landscape' ? 'landscape' : 'portrait';
  return {
    printer,
    side: !f.duplex ? 'simplex' : orientation === 'landscape' ? 'duplexshort' : 'duplexlong',
    orientation,
    scale: 'fit',
    copies: f.copies,
    sumatraPdfPath,
  };
}
