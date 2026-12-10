import { createContext } from "react";

export const DocumentPrintFormats = createContext<NonNullable<Window["__photographyEntry"]>["formats"]>(undefined);
