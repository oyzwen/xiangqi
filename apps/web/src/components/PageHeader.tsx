import { Link } from 'react-router-dom';

interface PageHeaderProps {
  title: string;
  right?: React.ReactNode;
  backTo?: string;
  backLabel?: string;
}

export function PageHeader({ title, right, backTo = '/', backLabel = '‹ 首页' }: PageHeaderProps) {
  return (
    <header className="page-header">
      <Link to={backTo} className="back">{backLabel}</Link>
      <h1>{title}</h1>
      <div className="header-right">{right}</div>
    </header>
  );
}
