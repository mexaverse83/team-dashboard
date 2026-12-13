// Import this module as a namespace, then destructure the needed components.
// Named imports let Turbopack emit differently ordered copies of Recharts on
// each route. Keep this export list narrow to avoid shipping unused charts.
export {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, LineChart,
  Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
