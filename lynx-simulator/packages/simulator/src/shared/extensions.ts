interface ExtensionPackage {
  name: string;
  version: string;
}

export interface PreparedExtensions {
  directory: string;
  temporary?: boolean;
  jsb: ExtensionPackage[];
  native: ExtensionPackage[];
}
