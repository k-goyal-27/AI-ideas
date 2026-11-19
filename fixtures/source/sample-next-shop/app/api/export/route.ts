import ExcelJS from "exceljs";

// Route handlers run on the server: heavy libraries here are not shipped to the browser.
export async function GET() {
  const wb = new ExcelJS.Workbook();
  return new Response(String(wb.creator));
}
